// @vitest-environment jsdom
import { createRef, useEffect, useRef, type Ref } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SidebarRow, type SidebarRowProps } from "./SidebarRow";

afterEach(cleanup);

function ButtonUseRefHarness({
  onObserved,
}: {
  onObserved: (el: HTMLButtonElement | null) => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    onObserved(ref.current);
  }, [onObserved]);
  return <SidebarRow ref={ref} type="submit" label="Create project" />;
}

function DivUseRefHarness({
  onObserved,
}: {
  onObserved: (el: HTMLDivElement | null) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    onObserved(ref.current);
  }, [onObserved]);
  return <SidebarRow as="div" ref={ref} label="Background jobs" data-testid="div-row" />;
}

function UnionForwarder(props: SidebarRowProps) {
  return <SidebarRow {...props} />;
}

function verifyRejectedPropCombinations() {
  const buttonRef = createRef<HTMLButtonElement>();
  const divRef = createRef<HTMLDivElement>();
  return (
    <>
      {/* @ts-expect-error `type` is disallowed when `as="div"`. */}
      <SidebarRow as="div" type="button" label="Invalid type" />
      {/* @ts-expect-error `HTMLDivElement` ref object is incompatible with a button row. */}
      <SidebarRow ref={divRef} label="Wrong button ref" />
      {/* @ts-expect-error `HTMLButtonElement` ref object is incompatible with a div row. */}
      <SidebarRow as="div" ref={buttonRef} label="Wrong div ref" />
    </>
  );
}

describe("SidebarRow discriminated props and ref typing", () => {
  it("forwards typed HTMLButtonElement refs and infers button type in untyped callback refs", () => {
    const objectRef = createRef<HTMLButtonElement>();
    const genericRef: Ref<HTMLElement> = createRef<HTMLElement>();
    let observedUseRef: HTMLButtonElement | null = null;
    let callbackButton: HTMLButtonElement | null = null;

    render(
      <>
        <SidebarRow ref={objectRef} label="Object button" />
        <SidebarRow as="button" ref={genericRef} label="Generic button" />
        <SidebarRow
          label="Callback button"
          ref={(el) => {
            const typed: HTMLButtonElement | null = el;
            callbackButton = typed;
          }}
        />
        <ButtonUseRefHarness
          onObserved={(el) => {
            observedUseRef = el;
          }}
        />
      </>,
    );

    const objectBtn = screen.getByRole("button", { name: "Object button" });
    const callbackBtn = screen.getByRole("button", { name: "Callback button" });
    const createBtn = screen.getByRole("button", { name: "Create project" }) as HTMLButtonElement;

    expect(objectRef.current).toBe(objectBtn);
    expect(callbackButton).toBe(callbackBtn);
    expect(observedUseRef).toBe(createBtn);
    expect(createBtn.type).toBe("submit");
  });

  it("forwards typed HTMLDivElement refs and infers div type in untyped callback refs", () => {
    const objectRef = createRef<HTMLDivElement>();
    const genericRef = createRef<HTMLElement>();
    let observedUseRef: HTMLDivElement | null = null;
    let callbackDiv: HTMLDivElement | null = null;

    render(
      <>
        <SidebarRow as="div" ref={objectRef} label="Object div" data-testid="obj-div" />
        <SidebarRow as="div" ref={genericRef} label="Generic div" data-testid="gen-div" />
        <SidebarRow
          as="div"
          label="Callback div"
          data-testid="cb-div"
          ref={(el) => {
            const typed: HTMLDivElement | null = el;
            callbackDiv = typed;
          }}
        />
        <DivUseRefHarness
          onObserved={(el) => {
            observedUseRef = el;
          }}
        />
        <UnionForwarder label="Forwarded button" />
        <UnionForwarder as="div" label="Forwarded div" data-testid="fwd-div" />
      </>,
    );

    expect(objectRef.current).toBe(screen.getByTestId("obj-div"));
    expect(genericRef.current).toBe(screen.getByTestId("gen-div"));
    expect(callbackDiv).toBe(screen.getByTestId("cb-div"));
    expect(observedUseRef).toBe(screen.getByTestId("div-row"));
    expect(screen.getByRole("button", { name: "Forwarded button" }).tagName).toBe("BUTTON");
    expect(screen.getByTestId("fwd-div").tagName).toBe("DIV");
    expect(typeof verifyRejectedPropCombinations).toBe("function");
  });
});
