/** Log lines and metric names come from elsewhere, and must not become links or pictures. */
export const plain = (text: string) =>
  text
    .replace(/[\\`*_{}[\]<>#|!~]/g, '\\$&')
    .replace(/https?:/g, (match) => `${match.slice(0, -1)}\\:`)
    .replace(/\s*\n\s*/g, ' ');

export const list = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
