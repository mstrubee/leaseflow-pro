/** Años que se pueden elegir al crear: el anterior, el actual, el siguiente y los que ya están en uso. */
export function budgetYearOptions(...inUse: number[]): number[] {
  const current = new Date().getFullYear();
  return [...new Set([current - 1, current, current + 1, ...inUse])].sort((a, b) => b - a);
}

/** Aviso cuando lo creado quedó en un año distinto del que muestra la pantalla. */
export function otherYearNotice(createdYear: number, pageYear: number): string {
  return createdYear === pageYear ? "" : ` Quedó en el año ${createdYear}: elige ese año en «Año» para verla.`;
}
