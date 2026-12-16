// Mini-schémas des outils Claude (remplace zod dans le bundle, vague 4 :
// zod pesait ~90 Ko embarqués pour 18 schémas d'outils). Même surface
// utilisée par tools.ts/crew.ts : string/number/boolean/enum/array/
// object/union, min/max/int/positive/optional/describe, safeParse avec
// issues, et JSON Schema pour l'API (additionalProperties: false,
// required = champs non optionnels, descriptions conservées).
// Validation stricte sans coercition, clés inconnues retirées des
// objets (comme zod par défaut) : l'entrée vient du modèle, jamais
// d'un fichier de confiance.

export interface SchemaIssue {
  path: Array<string | number>;
  message: string;
}

type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: SchemaIssue[] } };

type Shape = Record<string, Schema<unknown>>;

export class Schema<T> {
  readonly _type!: T;
  protected description?: string;
  protected isOptional = false;

  constructor(
    private readonly kind: string,
    private readonly check: (value: unknown, path: Array<string | number>, issues: SchemaIssue[]) => T | undefined,
    private readonly json: () => Record<string, unknown>,
  ) {}

  optional(): Schema<T | undefined> {
    const s = new Schema<T | undefined>(this.kind, (value, path, issues) => {
      if (value === undefined) return undefined;
      return this.check(value, path, issues);
    }, this.json);
    s.description = this.description;
    s.isOptional = true;
    return s;
  }

  describe(description: string): this {
    this.description = description;
    return this;
  }

  safeParse(value: unknown): ParseResult<T> {
    const issues: SchemaIssue[] = [];
    const data = this.check(value, [], issues);
    if (issues.length) return { success: false, error: { issues } };
    return { success: true, data: data as T };
  }

  toJSONSchema(): Record<string, unknown> {
    const out = this.json();
    if (this.description) out.description = this.description;
    return out;
  }

  /** Interne : validation d'un champ (object/array/union). */
  run(value: unknown, path: Array<string | number>, issues: SchemaIssue[]): unknown {
    return this.check(value, path, issues);
  }

  get optionalField(): boolean {
    return this.isOptional;
  }
}

const fail = (issues: SchemaIssue[], path: Array<string | number>, message: string): undefined => {
  issues.push({ path, message });
  return undefined;
};

class StringSchema extends Schema<string> {
  private minLen?: number;
  private maxLen?: number;
  constructor() {
    super('string', (value, path, issues) => {
      if (typeof value !== 'string') return fail(issues, path, 'chaîne attendue');
      if (this.minLen !== undefined && value.length < this.minLen) return fail(issues, path, `au moins ${this.minLen} caractères`);
      if (this.maxLen !== undefined && value.length > this.maxLen) return fail(issues, path, `au plus ${this.maxLen} caractères`);
      return value;
    }, () => ({
      type: 'string',
      ...(this.minLen !== undefined ? { minLength: this.minLen } : {}),
      ...(this.maxLen !== undefined ? { maxLength: this.maxLen } : {}),
    }));
  }
  min(n: number): this { this.minLen = n; return this; }
  max(n: number): this { this.maxLen = n; return this; }
}

class NumberSchema extends Schema<number> {
  private minVal?: number;
  private maxVal?: number;
  private integer = false;
  private positiveOnly = false;
  constructor() {
    super('number', (value, path, issues) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail(issues, path, 'nombre fini attendu');
      if (this.integer && !Number.isInteger(value)) return fail(issues, path, 'entier attendu');
      if (this.positiveOnly && value <= 0) return fail(issues, path, 'nombre > 0 attendu');
      if (this.minVal !== undefined && value < this.minVal) return fail(issues, path, `>= ${this.minVal} attendu`);
      if (this.maxVal !== undefined && value > this.maxVal) return fail(issues, path, `<= ${this.maxVal} attendu`);
      return value;
    }, () => ({
      type: this.integer ? 'integer' : 'number',
      ...(this.positiveOnly ? { exclusiveMinimum: 0 } : {}),
      ...(this.minVal !== undefined ? { minimum: this.minVal } : {}),
      ...(this.maxVal !== undefined ? { maximum: this.maxVal } : {}),
    }));
  }
  min(n: number): this { this.minVal = n; return this; }
  max(n: number): this { this.maxVal = n; return this; }
  int(): this { this.integer = true; return this; }
  positive(): this { this.positiveOnly = true; return this; }
}

class ArraySchema<T> extends Schema<T[]> {
  private minLen?: number;
  private maxLen?: number;
  constructor(private readonly inner: Schema<T>) {
    super('array', (value, path, issues) => {
      if (!Array.isArray(value)) return fail(issues, path, 'tableau attendu');
      if (this.minLen !== undefined && value.length < this.minLen) return fail(issues, path, `au moins ${this.minLen} éléments`);
      if (this.maxLen !== undefined && value.length > this.maxLen) return fail(issues, path, `au plus ${this.maxLen} éléments`);
      const out: T[] = [];
      value.forEach((item, i) => {
        const before = issues.length;
        const parsed = this.inner.run(item, [...path, i], issues);
        if (issues.length === before) out.push(parsed as T);
      });
      return out;
    }, () => ({
      type: 'array',
      items: this.inner.toJSONSchema(),
      ...(this.minLen !== undefined ? { minItems: this.minLen } : {}),
      ...(this.maxLen !== undefined ? { maxItems: this.maxLen } : {}),
    }));
  }
  min(n: number): this { this.minLen = n; return this; }
  max(n: number): this { this.maxLen = n; return this; }
}

type InferShape<S extends Shape> = {
  [K in keyof S]: S[K] extends Schema<infer T> ? T : never;
};

export const z = {
  string: (): StringSchema => new StringSchema(),
  number: (): NumberSchema => new NumberSchema(),
  boolean: (): Schema<boolean> => new Schema('boolean',
    (value, path, issues) => (typeof value === 'boolean' ? value : fail(issues, path, 'booléen attendu')),
    () => ({ type: 'boolean' })),
  enum: <const V extends readonly string[]>(values: V): Schema<V[number]> => new Schema('enum',
    (value, path, issues) => (typeof value === 'string' && (values as readonly string[]).includes(value)
      ? value as V[number]
      : fail(issues, path, `une valeur parmi : ${values.join(', ')}`)),
    () => ({ type: 'string', enum: [...values] })),
  array: <T>(inner: Schema<T>): ArraySchema<T> => new ArraySchema(inner),
  union: <const S extends readonly Schema<unknown>[]>(
    options: S,
  ): Schema<S[number] extends Schema<infer T> ? T : never> => new Schema('union',
    (value, path, issues) => {
      for (const option of options) {
        const trial: SchemaIssue[] = [];
        const parsed = option.run(value, path, trial);
        if (!trial.length) return parsed as never;
      }
      return fail(issues, path, 'aucune variante de l’union ne correspond') as never;
    },
    () => ({ anyOf: options.map((o) => o.toJSONSchema()) })),
  object: <S extends Shape>(shape: S): Schema<InferShape<S>> => new Schema('object',
    (value, path, issues) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return fail(issues, path, 'objet attendu');
      }
      const input = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(shape)) {
        if (input[key] === undefined && field.optionalField) continue;
        const before = issues.length;
        const parsed = field.run(input[key], [...path, key], issues);
        if (issues.length === before && parsed !== undefined) out[key] = parsed;
      }
      return out as InferShape<S>;
    },
    () => {
      const required = Object.entries(shape)
        .filter(([, field]) => !field.optionalField)
        .map(([key]) => key);
      return {
        type: 'object',
        properties: Object.fromEntries(
          Object.entries(shape).map(([key, field]) => [key, field.toJSONSchema()]),
        ),
        ...(required.length ? { required } : {}),
        additionalProperties: false,
      };
    }),
};

export type ZodType<T = unknown> = Schema<T>;
export type infer<S> = S extends Schema<infer T> ? T : never;
