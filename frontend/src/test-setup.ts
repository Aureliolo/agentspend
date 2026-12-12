import "@testing-library/jest-dom/vitest";

// jsdom swaps in its own Uint8Array, which the hashing code in Mesh rejects for Node's Buffers.
const nodeProto = Object.getPrototypeOf(Buffer.prototype) as {
  constructor: Uint8ArrayConstructor;
};
Object.assign(globalThis, { Uint8Array: nodeProto.constructor });

// jsdom does not implement scrolling.
Element.prototype.scrollIntoView = vi.fn();
