"use client";

/** Submit button that asks for confirmation first (cancelling the dialog cancels the form submit). */
export function ConfirmButton({
  message,
  className,
  children,
  form,
}: {
  message: string;
  className?: string;
  /** id of a form elsewhere on the page that this button submits */
  form?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      form={form}
      className={className}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
