import { Component, Store } from '@geajs/core';
import { withA11y, GeaA11y } from '../src/index';

class A extends withA11y(Component) {
    created(_props?: Record<string, any> | undefined): void {
        this.createA11y()
    }
}

class B extends withA11y(Store) {}

// @ts-expect-error
class C extends withA11y(Object) {}

const D = new GeaA11y();

void A, B, C, D
