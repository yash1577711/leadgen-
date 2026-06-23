import React from 'react';
import PropTypes from 'prop-types';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

const STATUS_STYLE = {
  new:            'badge-new',
  good_lead:      'badge-good',
  not_interested: 'badge-no',
  processing:     'badge-proc',
  bounced:        'badge-bounce',
};

const STATUS_DOT = {
  new:            'bg-blue-500',
  good_lead:      'bg-emerald-500',
  not_interested: 'bg-gray-400',
  processing:     'bg-amber-500',
  bounced:        'bg-red-500',
};

function StatusBadge({ status }) {
  const cls = STATUS_STYLE[status] || 'badge-no';
  const dot = STATUS_DOT[status] || 'bg-gray-400';
  return (
    <span className={cls}>
      <span className={['w-1.5 h-1.5 rounded-full shrink-0', dot].join(' ')} />
      {(status || 'unknown').replace(/_/g, ' ')}
    </span>
  );
}

StatusBadge.propTypes = { status: PropTypes.string };

function timeAgo(str) {
  try { return formatDistanceToNow(parseISO(str), { addSuffix: true }); } catch { return str || '—'; }
}

function RecentLeads({ leads = [] }) {
  const rows = (leads || []).slice(0, 8);

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">Recent Leads</span>
        <Link to="/leads" className="btn-ghost btn-sm text-blue-600 hover:bg-blue-50">
          View all <ArrowRight size={12} />
        </Link>
      </div>

      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              {['Business', 'Phone', 'Category', 'Source', 'Status', 'Added'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-10 text-gray-400 text-[0.8rem]">
                  No leads yet. Run the scraper to get started.
                </td>
              </tr>
            ) : rows.map((lead) => (
              <tr key={lead._id || lead.id}>
                <td className="font-medium text-gray-900 max-w-[200px] truncate">{lead.businessName || '—'}</td>
                <td className="font-mono text-[0.75rem]">{lead.phone || '—'}</td>
                <td className="capitalize">{(lead.category || '—').replace(/_/g, ' ')}</td>
                <td className="capitalize">{(lead.source || '—').replace(/_/g, ' ')}</td>
                <td><StatusBadge status={lead.status} /></td>
                <td className="text-gray-400 text-[0.75rem] whitespace-nowrap">{timeAgo(lead.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

RecentLeads.propTypes = {
  leads: PropTypes.arrayOf(PropTypes.shape({
    _id: PropTypes.string, businessName: PropTypes.string,
    phone: PropTypes.string, category: PropTypes.string,
    source: PropTypes.string, status: PropTypes.string, createdAt: PropTypes.string,
  })),
};

export default RecentLeads;
