// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
import type { NoticeSchedule } from '@northwrit/contracts';

export const FREQUENCY_OPTIONS = [
  { label: 'Every day', value: 'daily' },
  { label: 'Monday to Friday', value: 'weekdays' },
  { label: 'Every week', value: 'weekly' },
  { label: 'Every month', value: 'monthly' },
] as const;

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const getTimezoneOptions = (current: string) => {
  const zones = Intl.supportedValuesOf('timeZone');
  // A saved schedule can name a zone this browser does not list. Keep it selectable.
  return zones.includes(current) ? zones : [current, ...zones];
};

export const formatScheduleDescription = ({
  day,
  frequency,
  time,
  time_zone,
}: Pick<NoticeSchedule, 'day' | 'frequency' | 'time' | 'time_zone'>) => {
  const cadence = {
    daily: 'Every day',
    monthly: `Day ${day} of every month`,
    weekdays: 'Monday to Friday',
    weekly: `Every ${WEEKDAYS[(day ?? 1) - 1]}`,
  }[frequency];
  return `${cadence} at ${time} · ${time_zone.replaceAll('_', ' ')}`;
};

/** A planned time as its own clock reads it, which can differ from the reader's. */
export const formatRunMoment = (time: string, timeZone: string) =>
  new Date(time).toLocaleString(undefined, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    timeZone,
    timeZoneName: 'short',
    weekday: 'short',
    year: 'numeric',
  });
