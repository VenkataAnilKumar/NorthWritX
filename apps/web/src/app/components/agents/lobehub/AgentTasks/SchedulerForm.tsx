// Copyright (c) 2024/06/17 - current LobeHub LLC. All rights reserved.
// Modified for NorthWrit. See ../README.md and ../LICENSE.
'use client';

import type { NoticeSchedule } from '@northwrit/contracts';
import type { ReactNode } from 'react';

import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from '../../../ui/form-field';
import { FREQUENCY_OPTIONS, getTimezoneOptions, WEEKDAYS } from './scheduleText';
import styles from './schedule.module.css';

export type ScheduleTiming = Pick<NoticeSchedule, 'day' | 'frequency' | 'time' | 'time_zone'>;

interface SchedulerFormProps {
  disabled?: boolean;
  onChange: (timing: ScheduleTiming) => void;
  value: ScheduleTiming;
}

const control = `${FORM_CONTROL_GLASS_CLASS} h-10`;

const Field = ({ children, id, label }: { children: ReactNode; id: string; label: string }) => (
  <div className={styles.field}>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    {children}
  </div>
);

/** How often, on which day, at what time and in which time zone. */
const SchedulerForm = ({ disabled, onChange, value }: SchedulerFormProps) => {
  const { day, frequency, time, time_zone } = value;
  return (
    <div className={styles.form}>
      <Field id="schedule-frequency" label="Frequency">
        <select
          className={control}
          disabled={disabled}
          id="schedule-frequency"
          value={frequency}
          onChange={(event) => {
            const next = event.target.value as ScheduleTiming['frequency'];
            onChange({ ...value, day: next === 'weekly' || next === 'monthly' ? 1 : null, frequency: next });
          }}
        >
          {FREQUENCY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      {frequency === 'weekly' && (
        <Field id="schedule-weekday" label="Weekday">
          <select
            className={control}
            disabled={disabled}
            id="schedule-weekday"
            value={day ?? 1}
            onChange={(event) => onChange({ ...value, day: Number(event.target.value) })}
          >
            {WEEKDAYS.map((label, index) => (
              <option key={label} value={index + 1}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {frequency === 'monthly' && (
        <Field id="schedule-monthday" label="Day of the month">
          <select
            className={control}
            disabled={disabled}
            id="schedule-monthday"
            value={day ?? 1}
            onChange={(event) => onChange({ ...value, day: Number(event.target.value) })}
          >
            {Array.from({ length: 28 }, (_, index) => (
              <option key={index} value={index + 1}>
                {index + 1}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field id="schedule-time" label="Time">
        <input
          required
          className={control}
          disabled={disabled}
          id="schedule-time"
          type="time"
          value={time}
          onChange={(event) => onChange({ ...value, time: event.target.value })}
        />
      </Field>
      <Field id="schedule-zone" label="Time zone">
        <select
          className={control}
          disabled={disabled}
          id="schedule-zone"
          value={time_zone}
          onChange={(event) => onChange({ ...value, time_zone: event.target.value })}
        >
          {getTimezoneOptions(time_zone).map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
};

export default SchedulerForm;
