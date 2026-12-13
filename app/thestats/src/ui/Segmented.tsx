export function Segmented<T extends string>({ value, options, onChange, ariaLabel, wrap = false }: { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void; ariaLabel: string; wrap?: boolean }) {
  return (
    <div className={`segmented${wrap ? ' segmented--wrap' : ''}`} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'is-active' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
