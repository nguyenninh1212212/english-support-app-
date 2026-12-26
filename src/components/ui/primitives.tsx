import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md' | 'lg' | 'icon';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => {
    const variants: Record<string, string> = {
      primary:
        'bg-[#1D4ED8] text-white hover:bg-[#1E40AF] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] shadow-xs disabled:opacity-50',
      secondary:
        'bg-[#F1F5F9] text-[#0F172A] hover:bg-[#E2E8F0] dark:bg-[#21262D] dark:text-[#E6EDF3] dark:hover:bg-[#30363D] disabled:opacity-50',
      outline:
        'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3] dark:hover:bg-[#21262D] disabled:opacity-50',
      ghost:
        'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#21262D] dark:hover:text-[#F8FAFC] disabled:opacity-50',
      danger:
        'bg-[#DC2626] text-white hover:bg-[#B91C1C] dark:bg-[#EF4444] dark:hover:bg-[#DC2626] disabled:opacity-50',
    };
    const sizes: Record<string, string> = {
      sm: 'h-8 px-3 text-xs rounded-md gap-1.5',
      md: 'h-9 px-4 text-sm rounded-lg gap-2',
      lg: 'h-10 px-5 text-sm rounded-lg gap-2',
      icon: 'h-9 w-9 rounded-lg justify-center',
    };

    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3] dark:placeholder:text-[#6E7681] dark:focus:border-[#60A5FA]',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-lg border border-[#CBD5E1] bg-white p-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3] dark:placeholder:text-[#6E7681] dark:focus:border-[#60A5FA]',
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = 'Textarea';

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'w-full rounded-xl border border-[#E2E8F0] bg-white shadow-xl dark:border-[#30363D] dark:bg-[#161B22]',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] px-6 py-4 dark:border-[#262D38]">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{title}</h2>
            {description && (
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E]">{description}</p>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:bg-[#21262D] dark:hover:text-[#F8FAFC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[78vh] overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Xác nhận',
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidth="max-w-md">
      <p className="text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">{message}</p>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Hủy
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white/60 px-6 py-12 text-center dark:border-[#30363D] dark:bg-[#161B22]/50">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#475569] dark:bg-[#21262D] dark:text-[#94A3B8]">
        {icon}
      </div>
      <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-[#64748B] dark:text-[#8B949E]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="h-12 w-full animate-pulse rounded-lg bg-[#E2E8F0]/70 dark:bg-[#21262D]"
        />
      ))}
    </div>
  );
}
