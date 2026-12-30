import type { ReactNode } from 'react';

/** Drawn on a 20 by 20 grid with one stroke. They repeat the word beside them and mean nothing alone. */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    aria-hidden
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="size-5 shrink-0"
  >
    {children}
  </svg>
);

export const ICONS = {
  overview: (
    <Icon>
      <path d="M3 16V9M8 16V4M13 16v-5M17.5 16V7" />
    </Icon>
  ),
  agents: (
    <Icon>
      <circle cx="10" cy="10" r="2.2" />
      <path d="M10 2.8v3M10 14.2v3M2.8 10h3M14.2 10h3M5 5l1.8 1.8M13.2 13.2 15 15M15 5l-1.8 1.8M6.8 13.2 5 15" />
    </Icon>
  ),
  runs: (
    <Icon>
      <path d="M3 5.5h9M3 10h14M3 14.5h6" />
    </Icon>
  ),
  approvals: (
    <Icon>
      <path d="M10 2.8 16 5v4.6c0 3.6-2.4 6.3-6 7.6-3.6-1.3-6-4-6-7.6V5z" />
      <path d="m7.4 10 1.9 1.9 3.4-3.7" />
    </Icon>
  ),
  usage: (
    <Icon>
      <ellipse cx="10" cy="5.2" rx="6" ry="2.4" />
      <path d="M4 5.2v9.6c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4V5.2M4 10c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4" />
    </Icon>
  ),
  performance: (
    <Icon>
      <path d="M3.4 14.6a7.4 7.4 0 1 1 13.2 0" />
      <path d="m10 12 3.2-4.4" />
    </Icon>
  ),
  feedback: (
    <Icon>
      <path d="M3.5 4h13v9.5H9L5.5 17v-3.5h-2z" />
    </Icon>
  ),
  evaluations: (
    <Icon>
      <path d="M7.5 3h5M8.3 3v5L4 15.4A1.1 1.1 0 0 0 5 17h10a1.1 1.1 0 0 0 1-1.6L11.7 8V3M6 13h8" />
    </Icon>
  ),
  audit: (
    <Icon>
      <path d="M5 2.8h7.5L15.5 6v11.2H5zM7.8 8.5h5M7.8 11.5h5M7.8 14.3h3" />
    </Icon>
  ),
  members: (
    <Icon>
      <circle cx="7.5" cy="7" r="2.7" />
      <path d="M2.5 16.5c0-2.8 2.2-4.6 5-4.6s5 1.8 5 4.6M13 4.6a2.5 2.5 0 0 1 0 4.8M14.8 12.3c1.7.7 2.7 2.2 2.7 4.2" />
    </Icon>
  ),
  settings: (
    <Icon>
      <path d="M3 6h7M14 6h3M3 14h3M10 14h7" />
      <circle cx="12" cy="6" r="2" />
      <circle cx="8" cy="14" r="2" />
    </Icon>
  ),
  account: (
    <Icon>
      <circle cx="10" cy="7" r="3" />
      <path d="M4 17c0-3.2 2.6-5 6-5s6 1.8 6 5" />
    </Icon>
  ),
  theme: (
    <Icon>
      <circle cx="10" cy="10" r="6.8" />
      <path d="M10 3.2v13.6M10 6.5h5.8M10 10h6.8M10 13.5h5.8" />
    </Icon>
  ),
  leave: (
    <Icon>
      <path d="M8 3.5H4v13h4M12 6.5l3.5 3.5-3.5 3.5M15.5 10H8" />
    </Icon>
  ),
};

/** Each agent has a sign of its own, so it is found by shape in a list. */
const AGENT_SIGN: Record<string, ReactNode> = {
  'deep-research': (
    <>
      <circle cx="8.6" cy="8.6" r="5" />
      <path d="m12.4 12.4 4.4 4.4M6.4 8.6h4.4" />
    </>
  ),
  'software-engineering': <path d="M7 5.5 2.8 10 7 14.5M13 5.5l4.2 4.5-4.2 4.5M11.4 4 8.6 16" />,
  'incident-response': <path d="M2.5 11h3.2L8 4.5l3.6 11 2.2-4.5h3.7" />,
  'security-analyst': (
    <>
      <path d="M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z" />
      <circle cx="10" cy="10" r="2.1" />
    </>
  ),
  devops: (
    <>
      <path d="M3 4h14v5H3zM3 11h14v5H3z" />
      <path d="M6 6.5h.01M6 13.5h.01" />
    </>
  ),
  'architecture-review': (
    <path d="M7.5 3h5v4h-5zM2.5 13h5v4h-5zM12.5 13h5v4h-5zM10 7v3M5 13v-3h10v3" />
  ),
  supervisor: (
    <>
      <circle cx="10" cy="4.6" r="2" />
      <circle cx="4" cy="15" r="2" />
      <circle cx="10" cy="15" r="2" />
      <circle cx="16" cy="15" r="2" />
      <path d="M10 6.6V13M10 9.6 4.8 13.2M10 9.6l5.2 3.6" />
    </>
  ),
};
export const AgentSign = ({ agentId }: { agentId: string }) => (
  <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-panel text-accent">
    <Icon>{AGENT_SIGN[agentId] ?? <path d="M4 10.5 8 14.5 16 5.5" />}</Icon>
  </span>
);

/** Solid while the machine works, broken while it waits for a person. */
export const Brand = () => (
  <p className="flex items-center gap-2.5 font-display text-[1.0625rem] font-semibold [font-stretch:116%]">
    <svg aria-hidden viewBox="0 0 16 20" className="h-5 w-4">
      <path d="M4 1v18" className="stroke-mark" strokeWidth="4.5" />
      <path d="M12 1v4.5M12 7.8v4.5M12 14.5V19" className="stroke-mark-wait" strokeWidth="4.5" />
    </svg>
    Agent Platform
  </p>
);
