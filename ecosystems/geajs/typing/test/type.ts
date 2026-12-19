import { Component } from '@geajs/core';

import {
  ComponentProps,
  ComponentPropsWithRef,
  ComponentPropsWithoutRef,
  PropsWithChildren,
  PolymorphicProps,
  IsAny,
  IsNever,
  IsUnknown
} from '../src/types.js';

import {
  createElementSpec,
  isElementSpec,
  isElementSpecFor
} from '../src/element-spec.js';

/* ---------------------------------------
 * Test utilities
 * ------------------------------------- */

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2)
    ? true
    : false;

type Expect<T extends true> = T;

/* ---------------------------------------
 * Test components
 * ------------------------------------- */

class UserCard extends Component {
  declare props: {
    name: string;
    age: number;
    active?: boolean;
  };
}

function Greeting(props: {
  message: string;
  emphasized?: boolean;
}) {
  return null;
}

/* ---------------------------------------
 * ComponentProps tests
 * ------------------------------------- */

type UserCardProps =
  ComponentProps<typeof UserCard>;

type GreetingProps =
  ComponentProps<typeof Greeting>;

type ButtonProps =
  ComponentProps<'button'>;

const userCardProps: UserCardProps = {
  name: 'Alice',
  age: 20
};

const greetingProps: GreetingProps = {
  message: 'Hello'
};

const buttonProps: ButtonProps = {
  type: 'button',
  disabled: true,
  class: 'primary'
};

/* ---------------------------------------
 * Invalid props tests
 * ------------------------------------- */

// @ts-expect-error name is required
const invalidUserCard1: UserCardProps = {
  age: 20
};

const invalidUserCard2: UserCardProps = {
  name: 'Alice',
  // @ts-expect-error age must be a number
  age: '20'
};

// @ts-expect-error message is required
const invalidGreeting: GreetingProps = {};

const invalidButton: ButtonProps = {
  // @ts-expect-error disabled must be boolean
  disabled: 'yes'
};

/* ---------------------------------------
 * Ref tests
 * ------------------------------------- */

type UserCardWithRef =
  ComponentPropsWithRef<typeof UserCard>;

type UserCardWithoutRef =
  ComponentPropsWithoutRef<typeof UserCard>;

const userCardWithRef: UserCardWithRef = {
  name: 'Alice',
  age: 20,
  ref: new UserCard()
};

const userCardWithoutRef: UserCardWithoutRef = {
  name: 'Alice',
  age: 20
};

/* ---------------------------------------
 * Children tests
 * ------------------------------------- */

type CardProps = PropsWithChildren<{
  title: string;
}>;

const cardProps: CardProps = {
  title: 'Hello',
  children: 'Content'
};

/* ---------------------------------------
 * Element specification tests
 * ------------------------------------- */

const userCardSpec = createElementSpec(
  UserCard,
  {
    name: 'Alice',
    age: 20
  }
);

const greetingSpec = createElementSpec(
  Greeting,
  {
    message: 'Hello'
  }
);

const buttonSpec = createElementSpec(
  'button',
  {
    type: 'button',
    disabled: true
  },
  'save-button'
);

createElementSpec(UserCard, {
  name: 'Alice',
  // @ts-expect-error invalid UserCard props
  age: '20'
});

createElementSpec('button', {
  // @ts-expect-error invalid intrinsic props
  disabled: 'yes'
});

/* ---------------------------------------
 * Element guard tests
 * ------------------------------------- */

const unknownValue: unknown = userCardSpec;

if (isElementSpec(unknownValue)) {
  unknownValue.type;
  unknownValue.props;
}

if (isElementSpecFor(unknownValue, UserCard)) {
  const props: UserCardProps =
    unknownValue.props;
}

/* ---------------------------------------
 * Polymorphic props tests
 * ------------------------------------- */

type LinkProps = PolymorphicProps<
  'a',
  {
    tone?: 'normal' | 'subtle';
  }
>;

const linkProps: LinkProps = {
  as: 'a',
  href: '/home',
  tone: 'subtle'
};

const invalidLink: LinkProps = {
  as: 'a',
  // @ts-expect-error href must be a string
  href: 123
};

/* ---------------------------------------
 * Type utility tests
 * ------------------------------------- */

type AnyTest =
  Expect<Equal<IsAny<any>, true>>;

type NeverTest =
  Expect<Equal<IsNever<never>, true>>;

type UnknownTest =
  Expect<Equal<IsUnknown<unknown>, true>>;

type UserCardPropsTest =
  Expect<
    Equal<
      UserCardProps,
      {
        name: string;
        age: number;
        active?: boolean;
      }
    >
  >;

/* ---------------------------------------
 * Ensure variables are used
 * ------------------------------------- */

void userCardProps;
void greetingProps;
void buttonProps;
void userCardWithRef;
void userCardWithoutRef;
void cardProps;
void greetingSpec;
void buttonSpec;
void linkProps;
void invalidLink;