import type { AddressInfo } from 'node:net';
import { GenericContainer, TestContainers, Wait } from 'testcontainers';
import { expect, it, vi } from 'vitest';
import type { alertOverview } from '@platform/contracts';
import type { z } from 'zod';
import { startApp } from './harness.ts';

const IMAGE =
  'prom/alertmanager:v0.35.1@sha256:4e3d029e69c7f61dd53a2b31a3dc427a2b81736cffca185c0854075e07969e36';

/** The real program, set up as the settings page says, so that its format is not a guess of ours. */
it(
  'takes what a real Alertmanager sends, and hears when it is over',
  { timeout: 180_000 },
  async () => {
    const t = await startApp();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = t.app.server.address() as AddressInfo;
    await TestContainers.exposeHostPorts(port);
    const owner = await t.createUser('owner');
    const id = await t.createWorkspace(owner);
    const made = await owner.call('POST', `/workspaces/${id}/alerts/key`);
    const { key } = made.json<{ data: { key: string } }>().data;
    const config = `
route:
  receiver: agent-platform
  group_by: [alertname]
  group_wait: 0s
  group_interval: 1s
receivers:
  - name: agent-platform
    webhook_configs:
      - url: http://host.testcontainers.internal:${port}/api/v1/alerts/alertmanager
        max_alerts: 100
        http_config:
          authorization:
            credentials_file: /etc/alertmanager/agent-platform-key
`;
    const alertmanager = await new GenericContainer(IMAGE)
      .withExposedPorts(9093)
      .withCopyContentToContainer([
        { content: config, target: '/etc/alertmanager/alertmanager.yml' },
        { content: key, target: '/etc/alertmanager/agent-platform-key', mode: 0o644 },
      ])
      .withWaitStrategy(Wait.forHttp('/-/ready', 9093))
      .start();
    try {
      const post = async (endsAt?: string) => {
        const response = await fetch(
          `http://${alertmanager.getHost()}:${alertmanager.getMappedPort(9093)}/api/v2/alerts`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify([
              {
                labels: { alertname: 'HighErrorRate', service: 'checkout' },
                annotations: { summary: 'Requests fail' },
                startsAt: new Date(Date.now() - 60_000).toISOString(),
                ...(endsAt && { endsAt }),
              },
            ]),
          },
        );
        expect(response.status).toBe(200);
      };
      const incident = async () => {
        const response = await owner.call('GET', `/workspaces/${id}/alerts`);
        return response.json<{ data: z.output<typeof alertOverview> }>().data.incidents[0];
      };
      await post();
      await vi.waitFor(
        async () =>
          expect(await incident()).toMatchObject({
            title: 'HighErrorRate',
            problem: null,
            // The run is started a moment after the incident is there.
            executionId: expect.any(String) as string,
          }),
        { timeout: 20_000, interval: 300 },
      );
      await post(new Date().toISOString());
      await vi.waitFor(async () => expect((await incident())!.resolvedAt).not.toBeNull(), {
        timeout: 20_000,
        interval: 300,
      });
    } finally {
      await alertmanager.stop();
      await t.stop();
    }
  },
);
