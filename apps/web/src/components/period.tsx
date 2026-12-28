import { controlClass, Field } from './ui.tsx';

const PERIODS = [7, 30, 90, 365];

export const Period = ({ days, onChange }: { days: number; onChange: (days: number) => void }) => (
  <div className="mb-10 max-w-60">
    <Field label="Period">
      {(ids) => (
        <select
          {...ids}
          value={days}
          onChange={({ target }) => onChange(Number(target.value))}
          className={controlClass}
        >
          {PERIODS.map((period) => (
            <option key={period} value={period}>
              Last {period} days
            </option>
          ))}
        </select>
      )}
    </Field>
  </div>
);
