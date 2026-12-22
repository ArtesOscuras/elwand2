import { Network, ShieldCheck, Users } from 'lucide-react';
import type { GraphViewId } from '../types';

const CONTENT: Record<
  Exclude<GraphViewId, 'network'>,
  {
    title: string;
    eyebrow: string;
    description: string;
    icon: typeof Users;
    points: string[];
  }
> = {
  social: {
    title: 'Social graph',
    eyebrow: 'GRAPH / SOCIAL',
    description:
      'Relationships between people, social profiles, phone numbers and other identifiers discovered during the assessment.',
    icon: Users,
    points: [
      'People linked to domains, companies and usernames',
      'Social profiles, phone numbers and email addresses',
      'Shared identifiers and relationship paths',
    ],
  },
  'active-directory': {
    title: 'Active Directory',
    eyebrow: 'GRAPH / ACTIVE DIRECTORY',
    description:
      'A BloodHound-inspired attack-path view of AD objects, permissions and reachable privilege escalation routes.',
    icon: ShieldCheck,
    points: [
      'Users, groups, computers and organizational units',
      'ACLs, delegation and session relationships',
      'Shortest paths to privileged access',
    ],
  },
};

export function GraphPlaceholder({ view }: { view: Exclude<GraphViewId, 'network'> }) {
  const content = CONTENT[view];
  const Icon = content.icon;
  return (
    <div className="graph-placeholder">
      <header className="graph-placeholder__head">
        <div className="eyebrow">{content.eyebrow}</div>
        <h1 className="graph-placeholder__title">
          <Icon size={18} strokeWidth={1.6} />
          {content.title}
        </h1>
        <p className="graph-placeholder__description">{content.description}</p>
      </header>

      <div className="graph-placeholder__body">
        <div className="graph-placeholder__panel">
          <Network size={22} strokeWidth={1.3} />
          <strong>No data yet</strong>
          <span>
            This graph is not populated in the current session. It will become
            available as the corresponding inventory is discovered.
          </span>
        </div>
        <div className="graph-placeholder__features">
          <div className="graph-placeholder__features-title">Planned view</div>
          {content.points.map((point) => (
            <div className="graph-placeholder__feature" key={point}>
              <span className="graph-placeholder__dot" />
              {point}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
