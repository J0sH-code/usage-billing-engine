/**
 * Shared period helper.
 *
 * A period is a UTC calendar month: [period_start 00:00:00Z, period_end 00:00:00Z).
 * Every feature imports this module; no other code computes month boundaries.
 */

let clockFn = () => new Date();

function currentTime() {
  return clockFn();
}

function setClock(fn) {
  if (typeof fn !== 'function') {
    throw new TypeError('Clock must be a function returning a Date');
  }
  clockFn = fn;
}

function resetClock() {
  clockFn = () => new Date();
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * Period containing the given instant.
 *
 * @param {Date|string|number} [instant]
 * @returns {{ start: string, end: string, resetsAt: string, startDate: Date, endDate: Date }}
 */
function periodFor(instant = currentTime()) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) {
    throw new TypeError('Invalid instant');
  }

  const year = d.getUTCFullYear();
  const monthIndex = d.getUTCMonth(); // 0-based
  const start = `${year}-${pad2(monthIndex + 1)}-01`;

  const endYear = monthIndex === 11 ? year + 1 : year;
  const endMonth = monthIndex === 11 ? 1 : monthIndex + 2;
  const end = `${endYear}-${pad2(endMonth)}-01`;

  return {
    start,
    end,
    resetsAt: `${end}T00:00:00.000Z`,
    startDate: new Date(Date.UTC(year, monthIndex, 1)),
    endDate: new Date(Date.UTC(endYear, endMonth - 1, 1))
  };
}

/**
 * The most recently completed period, used by the close-period job.
 */
function lastClosedPeriod(instant = currentTime()) {
  const now = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(now.getTime())) {
    throw new TypeError('Invalid instant');
  }
  const firstOfThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const lastInstantOfPreviousMonth = new Date(firstOfThisMonth.getTime() - 1);
  return periodFor(lastInstantOfPreviousMonth);
}

/**
 * Whole seconds from `now` until `resetsAt`, floored at 1 (QTA-003).
 */
function retryAfterSeconds(resetsAt, now = currentTime()) {
  const reset = new Date(resetsAt);
  if (Number.isNaN(reset.getTime())) {
    throw new TypeError('Invalid resetsAt');
  }
  return Math.max(Math.ceil((reset.getTime() - now.getTime()) / 1000), 1);
}

module.exports = {
  currentTime,
  setClock,
  resetClock,
  periodFor,
  lastClosedPeriod,
  retryAfterSeconds
};
