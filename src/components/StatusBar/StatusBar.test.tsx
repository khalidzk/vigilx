import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { flush } from "solid-js";
import { registerStatusBarItem } from "../../lib/extensions/slots";
import StatusBar from "./StatusBar";

describe("StatusBar", () => {
  it("renders registered slot contributions and drops them on unregister", () => {
    const unregister = registerStatusBarItem({ id: "test.item", component: () => <span>插槽内容</span> });
    const { getByText, queryByText } = render(() => <StatusBar />);
    expect(getByText("插槽内容")).toBeTruthy();
    unregister();
    flush();
    expect(queryByText("插槽内容")).toBeNull();
  });
});
