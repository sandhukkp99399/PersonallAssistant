import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { ApiError } from '@pa/api-client';
import { messageOf } from '../services/api';
import { useZone } from '../stores/session';
import { toInput } from '../utils/format';
import { Button, ErrorNote, Field, Modal } from './ui';

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'datetime' | 'select' | 'url';
  options?: readonly (readonly [string, string])[];
  hint?: string;
  rows?: number;
}

/** One dialog for creating or editing any record. The shared schema validates here and again on the server. */
export function RecordForm({
  title,
  fields,
  schema,
  initial,
  submit,
  onClose,
  save = 'Save',
}: {
  title: string;
  fields: FieldDef[];
  schema: z.ZodObject;
  initial: Record<string, any>;
  submit: (v: Record<string, unknown>) => Promise<unknown>;
  onClose: () => void;
  save?: string;
}) {
  const tz = useZone();
  const isDate = (n: string) => fields.some((f) => f.name === n && f.type === 'datetime');
  const defaults = Object.fromEntries(
    fields.map((f) => [f.name, f.type === 'datetime' ? toInput(initial[f.name], tz) : (initial[f.name] ?? '')]),
  );
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Record<string, any>>({
    defaultValues: defaults,
    resolver: (values, ctx, opts) => {
      // An emptied date or link means "none".
      const clean = Object.fromEntries(Object.entries(values).map(([k, x]) => [k, x === '' && (isDate(k) || k === 'url') ? null : x]));
      return zodResolver(schema as any)(clean, ctx, opts as any) as any;
    },
  });
  const onSubmit = handleSubmit(async (values) => {
    try {
      await submit(values);
      onClose();
    } catch (e) {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fields)) if (k in defaults) setError(k, { message: m });
      setError('root', { message: messageOf(e) });
    }
  });
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {fields.map((f) => {
          const msg = errors[f.name]?.message as string | undefined;
          return (
            <Field
              key={f.name}
              label={f.label}
              hint={f.hint}
              error={msg?.startsWith('Invalid input') ? `Enter a value for ${f.label.toLowerCase()}` : msg}
            >
              {(a) =>
                f.type === 'textarea' ? (
                  <textarea className="control" rows={f.rows ?? 3} {...a} {...register(f.name)} />
                ) : f.type === 'select' ? (
                  <select className="control" {...a} {...register(f.name)}>
                    {f.options!.map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="control"
                    type={f.type === 'datetime' ? 'datetime-local' : f.type === 'url' ? 'url' : 'text'}
                    {...a}
                    {...register(f.name)}
                  />
                )
              }
            </Field>
          );
        })}
        {errors.root?.message && <ErrorNote error={errors.root.message} />}
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={isSubmitting}>
            {save}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
