import React from 'react';
import PropTypes from 'prop-types';

const STAGES = [
  { key: 'scraped',    label: 'Scraped',    color: '#6366f1', bg: '#eef2ff' },
  { key: 'outreached', label: 'Outreached', color: '#3b82f6', bg: '#eff6ff' },
  { key: 'responded',  label: 'Responded',  color: '#10b981', bg: '#f0fdf4' },
  { key: 'goodLeads',  label: 'Good Leads', color: '#f59e0b', bg: '#fffbeb' },
];

function pct(a, b) {
  if (!b) return 0;
  return Math.min(100, Math.round((a / b) * 100));
}

function fmt(n) { return (n || 0).toLocaleString('en-IN'); }

function OutreachProgress({ scraped = 0, outreached = 0, responded = 0, goodLeads = 0 }) {
  const vals = { scraped, outreached, responded, goodLeads };
  const max = Math.max(scraped || 1, 1);

  return (
    <div className="card h-full">
      <div className="card-header">
        <span className="card-title">Outreach Funnel</span>
      </div>
      <div className="card-body space-y-4">
        {STAGES.map(({ key, label, color, bg }) => {
          const val = vals[key] || 0;
          const width = pct(val, max);
          return (
            <div key={key}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[0.78rem] font-medium text-gray-600">{label}</span>
                <span className="text-[0.78rem] font-semibold text-gray-900 tabular-nums">{fmt(val)}</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden" style={{ background: bg }}>
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: width + '%', background: color }}
                />
              </div>
            </div>
          );
        })}

        <div className="pt-3 border-t border-gray-100 space-y-1.5">
          {[
            { label: 'Outreach rate',   a: outreached, b: scraped },
            { label: 'Response rate',   a: responded,  b: outreached },
            { label: 'Conversion rate', a: goodLeads,  b: responded },
          ].map(({ label, a, b }) => (
            <div key={label} className="flex items-center justify-between text-[0.78rem]">
              <span className="text-gray-500">{label}</span>
              <span className="font-semibold text-gray-900">{pct(a, b)}%</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

OutreachProgress.propTypes = {
  scraped: PropTypes.number, outreached: PropTypes.number,
  responded: PropTypes.number, goodLeads: PropTypes.number,
};

export default OutreachProgress;
