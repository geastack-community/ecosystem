# Guidelines for New Package Development

When developing a new package, it is generally recommended to use the following design:

| Library Type    Basic Form
| Stateless utility | Function |
| Functions that manage shared state | Store instances |
| Functions with independent state or resources | Classes or factories |
| Functions that integrate with the Component lifecycle | Mixins |
| Type definitions only | Types and interfaces |
