import { addDays } from './dates';
import { periodOf } from './history';
import type { AppData, ISODate, Settings } from './types';

/** What employees see in their portal; chosen by admins in Settings → Employee portal. */
export interface PortalSettings {
  /** The card with the hours of the period. */
  hoursCard: boolean;
  /** Compare the assigned hours with the contracted (or maximum) hours. */
  compareContract: boolean;
  hoursFormat: 'hours' | 'percent' | 'both';
  weekBreakdown: boolean;
  nextShift: boolean;
  /** "Add to calendar" buttons (.ics files). */
  calendar: boolean;
  /** Past periods sent with the roster; older ones are loaded on request. */
  pastPeriods: number;
  allowOlder: boolean;
  /** Show periods that aren't published yet (they may still change). */
  showDrafts: boolean;
  /** Push notification the evening before with tomorrow's shifts. */
  shiftReminder: boolean;
  /** Local time (HH:MM, in the business time zone) the reminder goes out. */
  reminderTime: string;
}

export const DEFAULT_PORTAL: PortalSettings = {
  hoursCard: true,
  compareContract: true,
  hoursFormat: 'hours',
  weekBreakdown: true,
  nextShift: true,
  calendar: true,
  pastPeriods: 2,
  allowOlder: true,
  showDrafts: false,
  shiftReminder: true,
  reminderTime: '19:00',
};

export const portalSettings = (s: Settings): PortalSettings => ({ ...DEFAULT_PORTAL, ...s.portal });

/** First day of the oldest period employees get without asking (the current one and `pastPeriods` before it). */
export function portalWindowStart(data: AppData, today: ISODate): ISODate {
  return addDays(periodOf(data, today), -portalSettings(data.settings).pastPeriods * data.settings.periodDays);
}
