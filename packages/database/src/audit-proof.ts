import { createHash, sign, verify, type KeyObject } from 'node:crypto';

/** A seal with everything needed to check it, without the platform or its database. */
export interface SealProof {
  workspaceId: string;
  number: number;
  /** Hash of the seal before. Empty for the first. */
  previous: string;
  hash: string;
  signature: string | null;
  /** The entries it covers as `audit_text` writes them, in order of their ids. */
  entries: string[];
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** The same as `audit_seal_hash` in the database. */
export const hashOf = ({ previous, number, entries }: SealProof) =>
  sha256([previous, number, entries.map(sha256).join('')].join(':'));

/** Says what is signed and for which log, so that a signature cannot serve elsewhere. */
const statement = ({ workspaceId, number, hash }: SealProof) =>
  Buffer.from(`agent-platform audit seal v1\n${workspaceId}\n${number}\n${hash}`);

export const signSeal = (seal: SealProof, privateKey: KeyObject) =>
  sign(null, statement(seal), privateKey).toString('base64');

export const isSigned = (seal: SealProof, publicKeys: KeyObject[]) =>
  publicKeys.some(
    (key) =>
      seal.signature !== null &&
      verify(null, statement(seal), key, Buffer.from(seal.signature, 'base64')),
  );

/** What is wrong with the seals of one workspace, given from the first one on. */
export function checkSeals(seals: SealProof[], publicKeys: KeyObject[]): string[] {
  const problems: string[] = [];
  let previous = '';
  seals.forEach((seal, index) => {
    const say = (what: string) => problems.push(`seal ${seal.number} ${what}`);
    if (seal.number !== index + 1) say(`stands where seal ${index + 1} should be`);
    if (seal.previous !== previous) say('does not follow the one before');
    if (hashOf(seal) !== seal.hash) say('does not fit its entries');
    if (!isSigned(seal, publicKeys))
      say(seal.signature === null ? 'is not signed' : 'has a false signature');
    previous = seal.hash;
  });
  return problems;
}
