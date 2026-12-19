import type {
  ComponentProps,
  ElementType,
  Key
} from './types.js';

/**
 * Private runtime brand.
 */
const elementSpecBrand: unique symbol =
  Symbol('gea-type-compat.element-spec');

/**
 * A typed element specification.
 *
 * IMPORTANT:
 *
 * This is NOT a Gea JSX runtime element.
 * It is a standalone typed descriptor.
 *
 * It can be used for:
 * - Typed component registries
 * - UI metadata
 * - Component configuration
 * - Typed composition descriptions
 *
 * It must not be passed to Gea's renderer
 * as though it were a native Gea element.
 */
export interface ElementOf<
  T extends ElementType
> {
  readonly [elementSpecBrand]: true;

  /**
   * Original component or intrinsic element.
   */
  readonly type: T;

  /**
   * Props accepted by the component.
   */
  readonly props: ComponentProps<T>;

  /**
   * Optional Gea-compatible key.
   */
  readonly key?: Key;
}

/**
 * Alias with an explicit name.
 */
export type ElementSpecOf<
  T extends ElementType
> = ElementOf<T>;

/**
 * Single element or readonly array.
 */
export type ElementsOf<
  T extends ElementType
> =
  | ElementOf<T>
  | readonly ElementOf<T>[];

/**
 * Distributes ElementOf across the complete
 * Gea ElementType union.
 */
type DistributeElement<T> =
  T extends ElementType
    ? ElementOf<T>
    : never;

/**
 * Any typed element specification.
 *
 * The distributive conditional preserves
 * component/props relationships.
 */
export type AnyElement =
  DistributeElement<ElementType>;

/**
 * Any typed element specification or array.
 */
export type AnyElements =
  | AnyElement
  | readonly AnyElement[];

/**
 * Creates a typed element specification.
 *
 * This function does not invoke Gea's renderer.
 */
export function createElementSpec<
  T extends ElementType
>(
  type: T,
  props: ComponentProps<T>,
  key?: Key
): ElementOf<T> {
  const spec = {
    [elementSpecBrand]: true as const,
    type,
    props,
    ...(key === undefined
      ? {}
      : { key })
  };

  return Object.freeze(spec) as ElementOf<T>;
}

/**
 * Checks whether a value is a typed element specification.
 */
export function isElementSpec(
  value: unknown
): value is AnyElement {
  return (
    typeof value === 'object'
    && value !== null
    && elementSpecBrand in value
  );
}

/**
 * Checks whether a value is a specification
 * for a particular component.
 */
export function isElementSpecFor<
  T extends ElementType
>(
  value: unknown,
  type: T
): value is ElementOf<T> {
  return (
    isElementSpec(value)
    && value.type === type
  );
}

/**
 * Extracts the component type from an element specification.
 */
export type ElementTypeOf<
  E
> =
  E extends {
    readonly type: infer T;
  }
    ? T
    : never;

/**
 * Extracts props from an element specification.
 */
export type ElementPropsOf<
  E
> =
  E extends {
    readonly props: infer P;
  }
    ? P
    : never;

/**
 * Extracts the key type.
 */
export type ElementKeyOf<
  E
> =
  E extends {
    readonly key?: infer K;
  }
    ? K
    : never;