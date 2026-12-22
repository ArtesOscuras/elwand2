import { FileText } from 'lucide-react';
import type { Report } from '../types';
import { MarkdownDoc } from '../components/markdown/MarkdownDoc';
import { Button, Tag } from '../components/ui/primitives';

function ReportDoc({ report }: { report: Report }) {
  if (report.id === 'r1') {
    return (
      <div className="report-doc">
        <div className="eyebrow">ACME internal · session 03</div>
        <h1>{report.title}</h1>
        <div className="report-doc__meta">
          <Tag solid>Markdown</Tag>
          <Tag>10 hosts</Tag>
          <Tag>48 web paths</Tag>
          <Tag>2 credentials</Tag>
          <Tag tone="warn">3 high-impact paths</Tag>
        </div>

        <h2>Executive summary</h2>
        <p>
          The internal range exposes a narrow but reliable path from an anonymous SMB
          read to domain administrator, plus two standalone web surfaces on 10.10.14.80.
          No service is directly exposed to the internet; the risk is concentrated in
          credential reuse, legacy share permissions and exposed web roots.
        </p>

        <h2>Findings</h2>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Asset</th>
              <th>Severity</th>
              <th>Finding</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>F-01</td>
              <td>fileshare</td>
              <td>High</td>
              <td>Anonymous read on backups/ exposes a service account reference.</td>
            </tr>
            <tr>
              <td>F-02</td>
              <td>ws-ops-01</td>
              <td>Critical</td>
              <td>svc_backup hash reused; local admin access confirmed over SMB.</td>
            </tr>
            <tr>
              <td>F-03</td>
              <td>dc01</td>
              <td>High</td>
              <td>Three kerberoastable SPNs; one crack queued in hashcat.</td>
            </tr>
            <tr>
              <td>F-04</td>
              <td>vpn-edge</td>
              <td>Medium</td>
              <td>FortiOS 7.2 fingerprint; no exploit validation performed.</td>
            </tr>
          </tbody>
        </table>

        <h2>Attack path</h2>
        <pre>{`fileshare (anonymous SMB)
  └─ backups/notes/ops.txt → svc_backup reference
       └─ NTLM hash reuse → ws-ops-01 (admin)
            └─ DPAPI material → dc01 (domain admin)

confidence: high
validation: credential reuse confirmed on 2 hosts`}</pre>

        <h2>Next steps</h2>
        <ul>
          <li>Collect DPAPI machine and user blobs from ws-ops-01.</li>
          <li>Finish the hashcat run for the three kerberoastable SPNs.</li>
          <li>Validate the vpn-edge fingerprint only if the internal path stalls.</li>
        </ul>
      </div>
    );
  }

  if (report.id === 'r2') {
    return (
      <div className="report-doc">
        <div className="eyebrow">ACME.INTERNAL · kerberos</div>
        <h1>{report.title}</h1>
        <div className="report-doc__meta">
          <Tag solid>Table</Tag>
          <Tag tone="warn">3 SPNs</Tag>
          <Tag>hashcat #13100</Tag>
        </div>
        <h2>Candidates</h2>
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>SPN</th>
              <th>Encryption</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>svc_sql</td>
              <td>MSSQLSvc/db01:1433</td>
              <td>RC4</td>
              <td>Cracking</td>
            </tr>
            <tr>
              <td>svc_web</td>
              <td>HTTP/intranet.acme.internal</td>
              <td>AES256</td>
              <td>Queued</td>
            </tr>
            <tr>
              <td>svc_backup</td>
              <td>HOST/ws-ops-01</td>
              <td>RC4</td>
              <td>Cracked</td>
            </tr>
          </tbody>
        </table>
        <h2>Notes</h2>
        <p>
          RC4 tickets are the fastest path. The cracked svc_backup ticket matches the
          credential already recovered from the SMB share, which confirms the reuse
          hypothesis rather than opening a new path.
        </p>
      </div>
    );
  }

  if (report.id === 'r3') {
    return (
      <div className="report-doc">
        <div className="eyebrow">attack surface · relations</div>
        <h1>{report.title}</h1>
        <div className="report-doc__meta">
          <Tag solid>Graph</Tag>
          <Tag>120 entities</Tag>
          <Tag>160 edges</Tag>
        </div>
        <h2>Primary path</h2>
        <pre>{`fileshare ──445/tcp──▶ svc_backup ──NTLM──▶ ws-ops-01 ──admin──▶ dc01`}</pre>
        <h2>Secondary paths</h2>
        <ul>
          <li>dc01 → j.doe → ACME.INTERNAL (domain admin context)</li>
          <li>ws-ops-01 → 3389/tcp RDP (exposed, NLA enabled)</li>
          <li>web-standalone → 80/tcp & 8080/tcp → 48 web paths (`.env`, `database.sql`, `/app/debug`)</li>
          <li>git.internal.lab → `/.git/config` exposed → deploy SSH key → git-server</li>
          <li>vpn-edge → 443/tcp HTTPS (fingerprint only, not validated)</li>
        </ul>
        <h2>Graph stats</h2>
        <table>
          <thead>
            <tr>
              <th>Kind</th>
              <th>Nodes</th>
              <th>Owned</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Machines</td>
              <td>10</td>
              <td>4</td>
            </tr>
            <tr>
              <td>Services</td>
              <td>14</td>
              <td>0</td>
            </tr>
            <tr>
              <td>Web paths</td>
              <td>52</td>
              <td>0</td>
            </tr>
            <tr>
              <td>Credentials</td>
              <td>4</td>
              <td>4</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="report-doc">
      <div className="eyebrow">host · 10.10.14.80 · workgroup</div>
      <h1>{report.title}</h1>
      <div className="report-doc__meta">
        <Tag solid>Markdown</Tag>
        <Tag>2 roots</Tag>
        <Tag>37 paths</Tag>
        <Tag>11 paths</Tag>
        <Tag tone="warn">.env exposed</Tag>
      </div>
      <h2>Fingerprint</h2>
      <pre>{`host: web-standalone (10.10.14.80)
domain: — (workgroup)
port 80:   nginx 1.24 · ACME Ops Portal · 37 paths
port 8080: Jetty 11  · ACME Internal App · 11 paths
interesting: /.env, /database.sql, /admin, /app/debug`}</pre>
      <h2>Root 80/tcp</h2>
      <p>
        The main portal leaks a <code>.env</code> file and a 48 MB SQL dump under
        <code>/backup/db.sql</code>. The admin panel is reachable but still requires
        credentials. Directories were enumerated with ffuf at 1 req/s.
      </p>
      <h2>Root 8080/tcp</h2>
      <p>
        The secondary app exposes <code>/app/v1</code>, <code>/app/v2</code>,
        <code>/app/static</code> and a 403-protected <code>/app/debug</code>.
        Both roots are stored as separate trees in the inventory.
      </p>
      <h2>Next steps</h2>
      <ul>
        <li>Review <code>.env</code> and <code>database.sql</code> for secrets.</li>
        <li>Test the admin panel with the recovered service credentials.</li>
        <li>Brute-force common paths on 8080 with the 403 bypass wordlist.</li>
      </ul>
    </div>
  );
}

export function ReportsWorkspace({
  reports,
  selectedId,
  onSelect,
}: {
  reports: Report[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const selected = reports.find((report) => report.id === selectedId) ?? reports[0];

  return (
    <div className="reports">
      <div className="report-list">
        <div className="toolbar" style={{ padding: '10px 12px' }}>
          <span className="eyebrow">Artifacts · {reports.length}</span>
        </div>
        {reports.map((report) => (
          <button
            key={report.id}
            type="button"
            className={`report-item ${report.id === selectedId ? 'is-active' : ''}`}
            onClick={() => onSelect(report.id)}
          >
            <span className="report-item__top">
              <FileText size={13} style={{ color: 'var(--text-muted)', flex: 'none' }} />
              <span className="report-item__title">{report.title}</span>
            </span>
            <span className="report-item__meta">
              <span>{report.type}</span>
              <span>·</span>
              <span>{report.updated}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="report-preview">
        <div className="report-preview__head">
          <span className="report-preview__title">{selected.title}</span>
          <Button size="sm" variant="primary">
            Export
          </Button>
          <Button size="sm">Copy</Button>
        </div>
        <div style={{ minHeight: 0, overflow: 'auto' }}>
          {selected.content ? (
            <MarkdownDoc content={selected.content} />
          ) : (
            <ReportDoc report={selected} />
          )}
        </div>
      </div>
    </div>
  );
}
