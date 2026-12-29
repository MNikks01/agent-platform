import type { Rollout } from '@platform/contracts';
import type { Problem, Snapshot } from './cluster.ts';

/**
 * Plans how to bring out a new image of a deployment, or how to go back to the revision before. Code
 * alone does this, from what the cluster keeps. Nothing is carried out: the commands are for a person.
 */

export interface RolloutRequest {
  namespace: string;
  name: string;
  /** The new image. Empty to go back. */
  image: string;
}

const REVISION = 'deployment.kubernetes.io/revision';
/** What stands in a command must not be able to end it. Kubernetes allows no more than this either. */
const PLAIN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
export const IMAGE = /^[a-z0-9][\w.:@/-]*$/i;

type Template = Snapshot['deployments'][number]['spec']['template'];
const containersOf = (template: Template | null | undefined) => template?.spec?.containers ?? [];
const revisionOf = ({ metadata }: { metadata: Snapshot['pods'][number]['metadata'] }) => {
  const revision = Number(metadata.annotations?.[REVISION]);
  return Number.isInteger(revision) && revision > 0 ? revision : undefined;
};
/** `registry:5000/shop/web` of `registry:5000/shop/web:1.2@sha256:…`. */
const repositoryOf = (image: string) => image.replace(/@.*$/, '').replace(/:[^:/]*$/, '');
const isMovable = (image: string) =>
  !image.includes('@') && (!/:[^:/]+$/.test(image) || image.endsWith(':latest'));

/** Names of what differs besides the image. Values can be secrets, so they are not given. */
function differences(from: Template, to: Template): string[] {
  const { containers: a = [], ...restFrom } = from.spec ?? {};
  const { containers: b = [], ...restTo } = to.spec ?? {};
  const changed = (one: object, other: object) =>
    [...new Set([...Object.keys(one), ...Object.keys(other)])].filter(
      (key) =>
        JSON.stringify(one[key as keyof typeof one]) !==
        JSON.stringify(other[key as keyof typeof other]),
    );
  const names = [...new Set([...a, ...b].map(({ name }) => name))];
  return [
    ...names.flatMap((name) => {
      const [old, next] = [a, b].map((all) => all.find((item) => item.name === name));
      if (!old || !next) return [`container ${name}`];
      return changed(old, next)
        .filter((key) => key !== 'image')
        .map((key) => `${key} of container ${name}`);
    }),
    ...changed(restFrom, restTo).map((key) => `${key} of the pod`),
  ].slice(0, 20);
}

/** Undefined if there is no such deployment. */
export function planRollout(
  cluster: Snapshot,
  { namespace, name, image }: RolloutRequest,
  problems: Pick<Problem, 'resource' | 'title' | 'level'>[],
): Rollout | undefined {
  const deployment = cluster.deployments.find(
    ({ metadata }) => metadata.namespace === namespace && metadata.name === name,
  );
  if (!deployment) return undefined;
  const { spec, metadata } = deployment;
  const resource = `Deployment ${namespace}/${name}`;
  const checks: Rollout['checks'] = [];
  const check = (state: Rollout['checks'][number]['state'], text: string) =>
    checks.push({ state, text });

  const revisions = cluster.replicasets
    .filter(
      (set) =>
        set.metadata.namespace === namespace &&
        set.metadata.ownerReferences?.some((o) => o.kind === 'Deployment' && o.name === name),
    )
    .flatMap((set) => {
      const revision = revisionOf(set);
      return revision ? [{ revision, template: set.spec?.template }] : [];
    })
    .toSorted((a, b) => b.revision - a.revision);
  const current = revisionOf(deployment);
  const earlier = revisions.find(({ revision }) => current && revision < current);
  const now = containersOf(spec.template);

  let changes: Rollout['changes'] = [];
  let differs: string[] = [];
  if (image) {
    const same = now.filter((item) => repositoryOf(item.image ?? '') === repositoryOf(image));
    const [target, ...more] = now.length === 1 ? now : same;
    if (!target || more.length) {
      check(
        'blocked',
        `It is not clear which container should get this image. There are: ${now.map((c) => c.name).join(', ') || 'none that could be read'}.`,
      );
    } else {
      changes = [{ container: target.name, before: target.image ?? '', after: image }];
      if (target.image === image) {
        check('blocked', 'This image is already set, so nothing would be brought out.');
      } else if (repositoryOf(target.image ?? '') !== repositoryOf(image)) {
        check(
          'warning',
          'The image comes from another place than the present one. Check the name.',
        );
      }
    }
    if (isMovable(image)) {
      check(
        'warning',
        'The image has no fixed version, so nobody can tell later what was running.',
      );
    }
  } else if (!earlier) {
    check('blocked', 'The cluster keeps no earlier revision to go back to.');
  } else {
    const before = containersOf(earlier.template);
    changes = now.flatMap(({ name: container, image: old }) => {
      const next = before.find((item) => item.name === container)?.image;
      return next && next !== old ? [{ container, before: old ?? '', after: next }] : [];
    });
    if (earlier.template) differs = differences(spec.template, earlier.template);
    if (!changes.length && !differs.length) {
      check('warning', 'The two revisions look the same, so going back may change nothing.');
    }
    if (before.some((item) => isMovable(item.image ?? ''))) {
      check(
        'warning',
        'The earlier image has no fixed version, so it may have been replaced since.',
      );
    }
    check('unknown', `The cluster does not keep whether revision ${earlier.revision} worked.`);
  }

  const replicas = spec.replicas ?? 1;
  if (spec.strategy?.type === 'Recreate') {
    check('warning', 'All pods stop before new ones start, so it will not answer for a while.');
  } else if (replicas === 1) {
    check('warning', 'There is only one pod. If the new one fails later, nothing else serves.');
  } else {
    check(replicas ? 'ok' : 'warning', `${replicas} pods are replaced one part after the other.`);
  }
  const unready = now.filter(({ readinessProbe }) => !readinessProbe).map((item) => item.name);
  check(
    unready.length ? 'warning' : 'ok',
    unready.length
      ? `Kubernetes cannot tell whether the new pods work: no readiness probe in ${unready.join(', ')}.`
      : 'Every container has a readiness probe, so a pod that does not answer stops the rollout.',
  );
  if (spec.paused)
    check('blocked', 'The deployment is paused, so a change would not be carried out.');
  const manager = metadata.labels?.['app.kubernetes.io/managed-by'];
  if (manager) {
    check(
      'warning',
      `${manager} manages this deployment and may undo a change made by hand. Make the change there.`,
    );
  }
  const troubles = problems.filter((item) => item.resource === resource && item.level !== 'advice');
  if (image && troubles.length) {
    const titles = troubles.map(({ title }) => title.toLowerCase()).join('; ');
    check('warning', `It already has problems, which a new version can hide: ${titles}.`);
  }
  check(
    'unknown',
    'Changes to a database, config maps, secrets and volumes are not part of a revision. Check that this version can work with them as they are now.',
  );

  const at = `deployment/${name} -n ${namespace}`;
  const [change] = changes;
  const names = [namespace, name, ...(image && change ? [change.container] : [])];
  if (!names.every((item) => PLAIN.test(item)) || !IMAGE.test(image || 'none')) {
    check('blocked', 'A name has characters that do not belong in a command.');
  }
  const isBlocked = checks.some(({ state }) => state === 'blocked');
  const act =
    image && change
      ? `kubectl set image ${at} ${change.container}=${image}`
      : `kubectl rollout undo ${at} --to-revision=${earlier?.revision ?? ''}`;
  const watch = {
    text: 'Wait until it has finished. It ends with an error if the new pods do not become ready.',
    command: `kubectl rollout status ${at} --timeout=10m`,
  };
  return {
    kind: image ? 'deploy' : 'rollback',
    resource,
    from: current ?? null,
    to: image ? null : (earlier?.revision ?? null),
    changes,
    differs,
    checks,
    steps: isBlocked
      ? []
      : [
          {
            text: 'Try it on the server without changing anything.',
            command: `${act} --dry-run=server`,
          },
          { text: 'Carry it out.', command: act },
          watch,
          {
            text: 'Run this agent for the namespace again, and look at your own measurements of errors and speed.',
            command: null,
          },
        ],
    undo:
      isBlocked || !current
        ? []
        : [
            {
              text: 'If it goes wrong, return to what runs now.',
              command: `kubectl rollout undo ${at} --to-revision=${current}`,
            },
            watch,
          ],
  };
}
