import { forwardRef, useId, type InputHTMLAttributes } from "react";

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

/** 文本输入：label 为可访问名称来源，placeholder 不作为唯一标签（design-spec §6.2）。 */
const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { label, hint, error, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const descId = `${fieldId}-desc`;
  return (
    <div className={`sj-field${error ? " sj-field--error" : ""}`}>
      {label && (
        <label className="sj-field__label" htmlFor={fieldId}>
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={fieldId}
        className={`sj-input${className ? ` ${className}` : ""}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? descId : undefined}
        {...rest}
      />
      {error ? (
        <p className="sj-field__error" id={descId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="sj-field__hint" id={descId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export default TextInput;
