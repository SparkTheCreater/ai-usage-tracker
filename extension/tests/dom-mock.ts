import { vi } from "vitest";

export type FakeElement = {
  id: string;
  innerHTML: string;
  textContent: string;
  title: string;
  hidden: boolean;
  disabled: boolean;
  value: string;
  checked: boolean;
  classNames: Set<string>;
  attributes: Record<string, string>;
  listeners: Record<string, Array<(event?: unknown) => unknown>>;
  classList: {
    toggle: (name: string, force?: boolean) => void;
    add: (name: string) => void;
    remove: (name: string) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  addEventListener: (type: string, fn: (event?: unknown) => unknown) => void;
  dispatch: (type: string, event?: unknown) => void;
};

export function createFakeElement(id: string): FakeElement {
  const classNames = new Set<string>();
  const element: FakeElement = {
    id,
    innerHTML: "",
    textContent: "",
    title: "",
    hidden: false,
    disabled: false,
    value: "",
    checked: false,
    classNames,
    attributes: {},
    listeners: {},
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classNames.has(name)) {
            classNames.delete(name);
          } else {
            classNames.add(name);
          }
          return;
        }
        if (force) {
          classNames.add(name);
        } else {
          classNames.delete(name);
        }
      },
      add(name) {
        classNames.add(name);
      },
      remove(name) {
        classNames.delete(name);
      },
      contains(name) {
        return classNames.has(name);
      },
    },
    setAttribute(name, value) {
      element.attributes[name] = value;
    },
    getAttribute(name) {
      return element.attributes[name] ?? null;
    },
    addEventListener(type, fn) {
      element.listeners[type] ??= [];
      element.listeners[type].push(fn);
    },
    dispatch(type, event) {
      for (const fn of element.listeners[type] ?? []) {
        fn(event);
      }
    },
  };
  return element;
}

export function installDocument(ids: string[]): Record<string, FakeElement> {
  const nodes = Object.fromEntries(ids.map((id) => [id, createFakeElement(id)]));
  vi.stubGlobal("document", {
    getElementById: (id: string) => nodes[id] ?? null,
  });
  return nodes;
}
