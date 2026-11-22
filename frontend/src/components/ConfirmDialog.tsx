import { ReactNode, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { Button, Modal } from './shared';

/** In-app replacement for window.confirm / window.alert, styled like the rest of the portal. */
type DialogOptions = {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger: a red button for destructive actions such as delete or cancel. */
  tone?: 'danger' | 'primary';
  /** Show a single OK button (an alert) instead of confirm / cancel. */
  alertOnly?: boolean;
};

let openDialog: ((options: DialogOptions) => Promise<boolean>) | null = null;

/** Ask the user to confirm. Resolves true when they press the confirm button. */
export const confirmDialog = (options: Omit<DialogOptions, 'alertOnly'>): Promise<boolean> =>
  openDialog ? openDialog(options) : Promise.resolve(window.confirm(`${options.title}\n\n${options.message}`));

/** Tell the user something. Resolves when they close it. */
export const alertDialog = (options: Omit<DialogOptions, 'alertOnly' | 'cancelLabel' | 'tone'>): Promise<void> =>
  (openDialog ? openDialog({ ...options, alertOnly: true }) : Promise.resolve(window.alert(options.message))).then(
    () => undefined,
  );

/** Mounted once in App; every confirmDialog / alertDialog call renders here. */
export function DialogHost() {
  const [options, setOptions] = useState<DialogOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    openDialog = next =>
      new Promise<boolean>(resolve => {
        resolver.current?.(false); // a newer dialog replaces any still open
        resolver.current = resolve;
        setOptions(next);
      });
    return () => {
      openDialog = null;
    };
  }, []);

  const close = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOptions(null);
  };

  const danger = options?.tone === 'danger';
  const Icon = options?.alertOnly ? Info : AlertTriangle;

  return (
    <Modal open={!!options} onClose={() => close(false)} title={options?.title || ''} id="app-dialog">
      {options && (
        <>
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                danger ? 'bg-red-500/15 text-red-500' : 'bg-blue-500/15 text-blue-500'
              }`}
            >
              <Icon size={18} />
            </span>
            <p
              className="whitespace-pre-line text-sm leading-relaxed text-slate-600 dark:text-slate-300"
              data-testid="app-dialog-message"
            >
              {options.message}
            </p>
          </div>
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            {!options.alertOnly && (
              <Button type="button" variant="outline" id="app-dialog-cancel" onClick={() => close(false)}>
                {options.cancelLabel || 'Go back'}
              </Button>
            )}
            <Button
              type="button"
              variant={danger ? 'danger' : 'primary'}
              id="app-dialog-confirm"
              autoFocus
              onClick={() => close(true)}
            >
              {options.confirmLabel || (options.alertOnly ? 'OK' : 'Confirm')}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
