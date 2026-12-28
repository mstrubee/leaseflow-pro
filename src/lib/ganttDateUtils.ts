import { addDays, isWeekend, format, parseISO, differenceInDays } from "date-fns";

export interface Holiday {
  date: string;
  name: string;
}

/**
 * Check if a date is a holiday
 */
export function isHoliday(date: Date, holidays: Holiday[]): boolean {
  const dateStr = format(date, "yyyy-MM-dd");
  return holidays.some(h => h.date === dateStr);
}

/**
 * Check if a date is a business day (not weekend, not holiday)
 */
export function isBusinessDay(date: Date, holidays: Holiday[]): boolean {
  return !isWeekend(date) && !isHoliday(date, holidays);
}

/**
 * Add business days to a date (skipping weekends and holidays)
 */
export function addBusinessDays(
  startDate: Date,
  days: number,
  holidays: Holiday[]
): Date {
  let result = new Date(startDate);
  let remaining = Math.abs(days);
  const direction = days >= 0 ? 1 : -1;

  while (remaining > 0) {
    result = addDays(result, direction);
    if (isBusinessDay(result, holidays)) {
      remaining--;
    }
  }

  return result;
}

/**
 * Calculate end date based on start date and duration
 */
export function calculateEndDate(
  startDate: Date | string,
  durationDays: number,
  durationType: "calendar" | "business",
  holidays: Holiday[]
): Date {
  const start = typeof startDate === "string" ? parseISO(startDate) : startDate;
  
  if (durationType === "business") {
    return addBusinessDays(start, durationDays - 1, holidays);
  } else {
    return addDays(start, durationDays - 1);
  }
}

/**
 * Calculate start date based on end date and duration
 */
export function calculateStartDate(
  endDate: Date | string,
  durationDays: number,
  durationType: "calendar" | "business",
  holidays: Holiday[]
): Date {
  const end = typeof endDate === "string" ? parseISO(endDate) : endDate;
  
  if (durationType === "business") {
    return addBusinessDays(end, -(durationDays - 1), holidays);
  } else {
    return addDays(end, -(durationDays - 1));
  }
}

/**
 * Calculate duration in days between two dates
 */
export function calculateDuration(
  startDate: Date | string,
  endDate: Date | string,
  durationType: "calendar" | "business",
  holidays: Holiday[]
): number {
  const start = typeof startDate === "string" ? parseISO(startDate) : startDate;
  const end = typeof endDate === "string" ? parseISO(endDate) : endDate;
  
  if (durationType === "business") {
    let count = 0;
    let current = new Date(start);
    while (current <= end) {
      if (isBusinessDay(current, holidays)) {
        count++;
      }
      current = addDays(current, 1);
    }
    return count;
  } else {
    return differenceInDays(end, start) + 1;
  }
}

/**
 * Apply lag to a date (after dependency ends)
 */
export function applyLag(
  date: Date | string,
  lagDays: number,
  lagType: "calendar" | "business",
  holidays: Holiday[]
): Date {
  const baseDate = typeof date === "string" ? parseISO(date) : date;
  
  if (lagDays === 0) {
    return addDays(baseDate, 1); // Start next day
  }
  
  if (lagType === "business") {
    return addBusinessDays(addDays(baseDate, 1), lagDays, holidays);
  } else {
    return addDays(baseDate, lagDays + 1);
  }
}

export interface EffectiveDates {
  start: string | null;
  end: string | null;
}

/**
 * Calcula las fechas EFECTIVAS de cada tarea: una hoja usa sus propias fechas;
 * una tarea madre refleja el mínimo inicio y máximo término de sus descendientes
 * (recursivo). Garantiza que la madre siempre refleje a sus hijas aunque el valor
 * guardado esté desactualizado. Toda vista o exportación que muestre fechas de
 * tareas madre debe usar esto y no start_date/end_date directamente.
 */
export function computeEffectiveDatesMap(
  tasks: Array<{
    id: string;
    parent_id: string | null;
    start_date: string | null;
    end_date: string | null;
  }>
): Map<string, EffectiveDates> {
  const childrenByParent = new Map<string, typeof tasks>();
  tasks.forEach((t) => {
    if (t.parent_id) {
      const arr = childrenByParent.get(t.parent_id) || [];
      arr.push(t);
      childrenByParent.set(t.parent_id, arr);
    }
  });
  const memo = new Map<string, EffectiveDates>();
  const compute = (task: (typeof tasks)[number]): EffectiveDates => {
    const cached = memo.get(task.id);
    if (cached) return cached;
    const kids = childrenByParent.get(task.id) || [];
    if (kids.length === 0) {
      const r = { start: task.start_date, end: task.end_date };
      memo.set(task.id, r);
      return r;
    }
    let minStart: string | null = null;
    let maxEnd: string | null = null;
    for (const c of kids) {
      const { start, end } = compute(c);
      if (start && (!minStart || start < minStart)) minStart = start;
      if (end && (!maxEnd || end > maxEnd)) maxEnd = end;
    }
    const r = { start: minStart, end: maxEnd };
    memo.set(task.id, r);
    return r;
  };
  tasks.forEach((t) => compute(t));
  return memo;
}

/**
 * Auto-progress (0-100) based on today's date vs task start/end
 */
export function computeAutoProgress(task: {
  start_date: string | null;
  end_date: string | null;
}): number {
  if (!task.start_date || !task.end_date) return 0;
  const start = parseISO(task.start_date).getTime();
  const end = parseISO(task.end_date).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const now = today.getTime();
  if (now <= start) return 0;
  if (now >= end) return 100;
  const total = end - start;
  if (total <= 0) return 0;
  return Math.round(((now - start) / total) * 100);
}

/**
 * Progreso EFECTIVO de cada tarea: una hoja usa su progreso manual (> 0) o, si no
 * tiene, el automático según la fecha de hoy; una tarea madre muestra el promedio
 * de sus hijas ponderado por duración (recursivo). Toda vista o exportación que
 * muestre progreso debe usar esto y no task.progress directamente.
 */
export function computeEffectiveProgressMap(
  tasks: Array<{
    id: string;
    parent_id: string | null;
    start_date: string | null;
    end_date: string | null;
    duration_days: number;
    progress: number | null;
  }>
): Map<string, number> {
  const childrenByParent = new Map<string, typeof tasks>();
  tasks.forEach((t) => {
    if (t.parent_id) {
      const arr = childrenByParent.get(t.parent_id) || [];
      arr.push(t);
      childrenByParent.set(t.parent_id, arr);
    }
  });
  const memo = new Map<string, number>();
  const compute = (task: (typeof tasks)[number]): number => {
    const cached = memo.get(task.id);
    if (cached !== undefined) return cached;
    const kids = childrenByParent.get(task.id) || [];
    let result: number;
    if (kids.length === 0) {
      result = task.progress && task.progress > 0 ? task.progress : computeAutoProgress(task);
    } else {
      let totalWeight = 0;
      let acc = 0;
      for (const c of kids) {
        const weight = c.duration_days && c.duration_days > 0 ? c.duration_days : 1;
        totalWeight += weight;
        acc += weight * compute(c);
      }
      result = Math.round(acc / totalWeight);
    }
    memo.set(task.id, result);
    return result;
  };
  tasks.forEach((t) => compute(t));
  return memo;
}

/**
 * Get date range for Gantt chart display
 */
export function getGanttDateRange(
  tasks: Array<{ start_date: string | null; end_date: string | null }>
): { minDate: Date; maxDate: Date } {
  const dates: Date[] = [];
  
  tasks.forEach(task => {
    if (task.start_date) dates.push(parseISO(task.start_date));
    if (task.end_date) dates.push(parseISO(task.end_date));
  });

  if (dates.length === 0) {
    const today = new Date();
    return {
      minDate: addDays(today, -7),
      maxDate: addDays(today, 90),
    };
  }

  const minDate = new Date(Math.min(...dates.map(d => d.getTime())));
  const maxDate = new Date(Math.max(...dates.map(d => d.getTime())));

  return {
    minDate: addDays(minDate, -7),
    maxDate: addDays(maxDate, 14),
  };
}

/**
 * Get status color based on task status and dates
 */
export function getTaskStatusColor(
  status: string,
  endDate: string | null
): string {
  if (status === "completed") return "bg-green-500";
  if (status === "delayed") return "bg-red-500";
  if (status === "in_progress") {
    if (endDate && parseISO(endDate) < new Date()) {
      return "bg-red-500"; // Overdue
    }
    return "bg-blue-500";
  }
  // pending
  if (endDate && parseISO(endDate) < new Date()) {
    return "bg-red-500"; // Overdue
  }
  return "bg-gray-400";
}

/**
 * Format date for display
 */
export function formatGanttDate(date: string | Date | null): string {
  if (!date) return "-";
  const d = typeof date === "string" ? parseISO(date) : date;
  return format(d, "dd/MM/yyyy");
}
