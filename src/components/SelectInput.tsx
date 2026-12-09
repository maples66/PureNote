import { forwardRef, useId, type SelectHTMLAttributes } from "react";

export interface SelectInputProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
}

/** 选择框：原生 select 便于键盘 / 移动端体验。 */
const SelectInput = forwardRef<HTMLSelectElement, SelectInputProps>(function SelectInput(
  { label, hint, id, className, children, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="sj-field">
      {label && (
        <label className="sj-field__label" htmlFor={fieldId}>
          {label}
        </label>
      )}
      <select
        ref={ref}
        id={fieldId}
        className={`sj-select${className ? ` ${className}` : ""}`}
        {...rest}
      >
        {children}
      </select>
      {hint && <p className="sj-field__hint">{hint}</p>}
    </div>
  );
});

export default SelectInput;
