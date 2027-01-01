function parseISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : date;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function getScheduleWeekStarts(startDate, endDate) {
  const start = parseISODate(startDate);
  const end = parseISODate(endDate);
  if (!start || !end || start > end) return [];

  const firstWeek = new Date(start);
  firstWeek.setUTCDate(firstWeek.getUTCDate() - ((firstWeek.getUTCDay() + 6) % 7));
  const lastWeek = new Date(end);
  lastWeek.setUTCDate(lastWeek.getUTCDate() - ((lastWeek.getUTCDay() + 6) % 7));

  const weeks = [];
  for (const week = new Date(firstWeek); week <= lastWeek; week.setUTCDate(week.getUTCDate() + 7)) {
    weeks.push(isoDate(week));
  }
  return weeks;
}

export function buildManualWeeklySchedules({
  startDate,
  endDate,
  employees,
  closedDays = []
}) {
  const weekStarts = getScheduleWeekStarts(startDate, endDate);
  if (!weekStarts.length) return [];

  return weekStarts.map(weekStart => {
    const start = new Date(`${weekStart}T00:00:00.000Z`);
    const weekDates = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(start);
      date.setUTCDate(date.getUTCDate() + index);
      return isoDate(date);
    });
    const employeeRows = employees.map(employee => ({
      ...employee,
      shifts: Object.fromEntries(weekDates.map(date => {
        if (date < startDate || date > endDate) return [date, ""];
        const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
        return [date, closedDays.includes(day) ? "OFF" : ""];
      }))
    }));

    return {
      week_start: weekStart,
      week_end: weekDates[6],
      schedule: {
        employees: employeeRows,
        manual_period: { start_date: startDate, end_date: endDate }
      }
    };
  });
}
