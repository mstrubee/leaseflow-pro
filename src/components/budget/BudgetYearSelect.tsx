import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { budgetYearOptions } from "@/lib/budgetYearOptions";

interface Props {
  value: number;
  /** Año que se está viendo en la pantalla desde la que se abrió el formulario. */
  pageYear: number;
  onChange: (year: number) => void;
  disabled?: boolean;
}

/** Año del presupuesto al que se imputa la solicitud u OC que se está creando. */
export function BudgetYearSelect({ value, pageYear, onChange, disabled }: Props) {
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="budget-year" className="shrink-0">Año del presupuesto</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(Number(v))} disabled={disabled}>
        <SelectTrigger id="budget-year" className="w-28 h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {budgetYearOptions(pageYear, value).map((y) => (
            <SelectItem key={y} value={String(y)}>{y}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
