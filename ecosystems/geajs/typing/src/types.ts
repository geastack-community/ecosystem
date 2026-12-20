import type {
  JSX as GeaJSX
} from '@geajs/core/jsx-runtime';

/**
 * Gea's supported JSX element types.
 *
 * Includes:
 * - Intrinsic elements
 * - Function components
 * - Class components
 */
export type ElementType = GeaJSX.ElementType;

/**
 * HTML intrinsic element names.
 */
export type IntrinsicElementType =
  keyof GeaJSX.IntrinsicElements;

/**
 * Props of a Gea intrinsic element,
 * function component, or class component.
 *
 * Unlike React.ComponentProps, this implementation
 * uses Gea's actual JSX type definitions.
 */
export type ComponentProps<
  T extends ElementType
> =
  T extends keyof GeaJSX.IntrinsicElements
    ? GeaJSX.IntrinsicElements[T]
    : T extends abstract new (
        ...args: any[]
      ) => infer Instance
      ? Instance extends {
          props: infer Props;
        }
        ? Props
        : never
      : T extends (
          props: infer Props,
          ...args: any[]
        ) => any
        ? Props
        : never;

/**
 * Gea-compatible renderable values.
 *
 * Mirrors the runtime Renderable union:
 * Node, primitives, nullish values and nested arrays.
 */
export type GeaRenderable =
  | Node
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly GeaRenderable[];

/**
 * Key accepted by Gea JSX.
 */
export type Key = string | number;

/**
 * Adds children to a props type.
 */
export type PropsWithChildren<
  P extends object,
  Child = GeaRenderable
> =
  P & {
    children?: Child;
  };

/**
 * Removes ref from a props type.
 */
export type PropsWithoutRef<
  P extends object
> = Omit<P, 'ref'>;

/**
 * Gets the instance type of a class component.
 *
 * This is intentionally limited to class components.
 * Gea's intrinsic element ref is typed as any,
 * so it cannot provide an equivalent safe DOM ref API.
 */
export type ElementRef<
  T extends ElementType
> =
  T extends abstract new (
    ...args: any[]
  ) => infer Instance
    ? Instance
    : never;

/**
 * Props with class component ref support.
 *
 * Gea's JSX runtime defines IntrinsicClassAttributes<T>
 * with ref?: T.
 */
export type ComponentPropsWithRef<
  T extends ElementType
> =
  T extends abstract new (
    ...args: any[]
  ) => infer Instance
    ? ComponentPropsWithoutRef<T> & {
        ref?: Instance;
      }
    : ComponentProps<T>;

/**
 * Props without ref.
 */
export type ComponentPropsWithoutRef<
  T extends ElementType
> =
  PropsWithoutRef<ComponentProps<T>>;

/**
 * Simplifies intersections and mapped types.
 */
export type Simplify<T> = {
  [K in keyof T]: T[K];
} & {};

/**
 * Merges two object types.
 *
 * Properties from Override take precedence.
 */
export type Merge<
  Base extends object,
  Override extends object
> =
  Simplify<
    Omit<Base, keyof Override> & Override
  >;

/**
 * Distributive Omit.
 *
 * Preserves unions.
 */
export type DistributiveOmit<
  T,
  K extends PropertyKey
> =
  T extends unknown
    ? Omit<T, Extract<keyof T, K>>
    : never;

/**
 * Distributive Pick.
 */
export type DistributivePick<
  T,
  K extends PropertyKey
> =
  T extends unknown
    ? Pick<T, Extract<keyof T, K>>
    : never;

/**
 * Optional property keys.
 */
export type OptionalKeys<
  T extends object
> = {
  [K in keyof T]-?:
    {} extends Pick<T, K>
      ? K
      : never;
}[keyof T];

/**
 * Required property keys.
 */
export type RequiredKeys<
  T extends object
> = Exclude<
  keyof T,
  OptionalKeys<T>
>;

/**
 * Checks whether T is any.
 */
export type IsAny<T> =
  0 extends (1 & T)
    ? true
    : false;

/**
 * Checks whether T is never.
 */
export type IsNever<T> =
  [T] extends [never]
    ? true
    : false;

/**
 * Checks whether T is unknown.
 */
export type IsUnknown<T> =
  IsAny<T> extends true
    ? false
    : unknown extends T
      ? [keyof T] extends [never]
        ? true
        : false
      : false;

/**
 * Gea-compatible event handler.
 *
 * Uses the bivariance technique to allow
 * event handler assignment patterns commonly
 * used by UI frameworks.
 */
export type EventHandler<
  E extends Event = Event
> = {
  bivarianceHack(event: E): void;
}['bivarianceHack'];

/**
 * Props for polymorphic components.
 *
 * The `as` property selects the underlying
 * Gea intrinsic element or component.
 */
export type PolymorphicProps<
  C extends ElementType,
  OwnProps extends object = {}
> =
  Simplify<
    OwnProps
    & {
        as?: C;
      }
    & DistributiveOmit<
        ComponentProps<C>,
        keyof OwnProps | 'as'
      >
  >;

/**
 * Creates a type with all properties readonly.
 */
export type DeepReadonly<T> =
  T extends (...args: any[]) => any
    ? T
    : T extends object
      ? {
          readonly [K in keyof T]:
            DeepReadonly<T[K]>;
        }
      : T;

/**
 * Creates a type with all properties mutable.
 */
export type DeepMutable<T> =
  T extends (...args: any[]) => any
    ? T
    : T extends object
      ? {
          -readonly [K in keyof T]:
            DeepMutable<T[K]>;
        }
      : T;
