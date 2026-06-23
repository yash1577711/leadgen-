import React from 'react';
import PropTypes from 'prop-types';
import { TrendingUp, TrendingDown } from 'lucide-react';

const colorMap = {
  blue:   { icon: 'bg-blue-50 text-blue-600',    border: 'border-blue-100' },
  green:  { icon: 'bg-emerald-50 text-emerald-600', border: 'border-emerald-100' },
  purple: { icon: 'bg-violet-50 text-violet-600', border: 'border-violet-100' },
  orange: { icon: 'bg-orange-50 text-orange-600', border: 'border-orange-100' },
  red:    { icon: 'bg-red-50 text-red-600',       border: 'border-red-100' },
  indigo: { icon: 'bg-indigo-50 text-indigo-600', border: 'border-indigo-100' },
  teal:   { icon: 'bg-teal-50 text-teal-600',     border: 'border-teal-100' },
};

function StatsCard({ title, value = null, Icon = null, color = 'blue', trend = null, subtitle = null }) {
  const palette = colorMap[color] || colorMap.blue;
  const isPositive = trend >= 0;

  return (
    <div className={['card border flex-1 min-w-[160px] relative overflow-hidden', palette.border].join(' ')}>
      {/* Subtle corner accent */}
      <div className="absolute top-0 right-0 w-20 h-20 rounded-full bg-current opacity-[0.03] translate-x-6 -translate-y-6" />

      <div className="px-5 py-4">
        {/* Header */}
        <div className="flex items-start justify-between mb-3">
          <p className="text-[0.75rem] font-medium text-gray-500 uppercase tracking-wider leading-none">{title}</p>
          {Icon && (
            <div className={['w-8 h-8 rounded-lg flex items-center justify-center shrink-0', palette.icon].join(' ')}>
              <Icon size={15} />
            </div>
          )}
        </div>

        {/* Value */}
        <div className="stat-num mb-1.5">
          {typeof value === 'number' ? value.toLocaleString('en-IN') : (value ?? '—')}
        </div>

        {/* Subtitle or trend */}
        {subtitle ? (
          <p className="text-[0.75rem] text-gray-400">{subtitle}</p>
        ) : trend !== null && trend !== undefined ? (
          <div className={[
            'inline-flex items-center gap-1 text-[0.7rem] font-medium px-1.5 py-0.5 rounded-md',
            isPositive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600',
          ].join(' ')}>
            {isPositive ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
            {Math.abs(trend)}% vs last 30d
          </div>
        ) : null}
      </div>
    </div>
  );
}

StatsCard.propTypes = {
  title:    PropTypes.string.isRequired,
  value:    PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  Icon:     PropTypes.elementType,
  color:    PropTypes.oneOf(['blue', 'green', 'purple', 'orange', 'red', 'indigo', 'teal']),
  trend:    PropTypes.number,
  subtitle: PropTypes.string,
};


export default StatsCard;
