'use client';
import { useState } from 'react';
import { controlClass, Field } from './ui.tsx';

interface Property {
  type?: string;
  format?: string;
  title?: string;
  description?: string;
  enum?: string[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}
interface Schema {
  properties?: Record<string, Property>;
  required?: string[];
}

const isNumber = ({ type }: Property) => type === 'integer' || type === 'number';

const isTime = ({ format }: Property) => format === 'date-time';

/**
 * A form for an agent's own input schema, so a new agent needs no new screen. It covers text,
 * numbers, choices, switches, days and times. The server validates the result against the full schema.
 */
export function InputFields({ schema }: { schema: Schema }) {
  return Object.entries(schema.properties ?? {}).map(([name, property]) => (
    <Field key={name} label={property.title ?? name} hint={property.description}>
      {(ids) => (
        <Control
          ids={ids}
          name={name}
          property={property}
          required={schema.required?.includes(name) ?? false}
        />
      )}
    </Field>
  ));
}

function Control({
  ids,
  name,
  property,
  required,
}: {
  ids: { id: string };
  name: string;
  property: Property;
  required: boolean;
}) {
  const [length, setLength] = useState(0);
  const common = { ...ids, name, required, className: controlClass };
  const { default: initial } = property;
  const start = typeof initial === 'string' || typeof initial === 'number' ? initial : '';
  if (property.enum) {
    return (
      <select {...common} defaultValue={start}>
        {property.enum.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    );
  }
  if (property.type === 'boolean') {
    return (
      <input
        {...ids}
        name={name}
        type="checkbox"
        defaultChecked={initial === true}
        className="size-5"
      />
    );
  }
  if (isNumber(property)) {
    return (
      <input
        {...common}
        type="number"
        defaultValue={start}
        min={property.minimum}
        max={property.maximum}
      />
    );
  }
  if (property.format === 'date') return <input {...common} type="date" />;
  if (isTime(property)) return <input {...common} type="datetime-local" />;
  const { minLength, maxLength } = property;
  if ((maxLength ?? 0) <= 500) {
    return <input {...common} defaultValue={start} minLength={minLength} maxLength={maxLength} />;
  }
  return (
    <>
      <textarea
        {...common}
        rows={5}
        defaultValue={start}
        minLength={minLength}
        maxLength={maxLength}
        onChange={(event) => setLength(event.target.value.length)}
      />
      {length > maxLength! * 0.8 && (
        <p className="text-sm text-soft">
          {length} of {maxLength} characters
        </p>
      )}
    </>
  );
}

/** Reads the form back into the types the schema names. Empty optional fields are left out. */
export function readInput(schema: Schema, form: FormData): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    const value = form.get(name);
    if (property.type === 'boolean') input[name] = value === 'on';
    // The browser gives the reader's local time without saying so.
    else if (typeof value === 'string' && value && isTime(property))
      input[name] = new Date(value).toISOString();
    else if (value) input[name] = isNumber(property) ? Number(value) : value;
  }
  return input;
}
