import { fireEvent, render, screen } from "@testing-library/react";
import Dropdown, { type DropdownOption } from "@/components/ui/Dropdown";

const OPTIONS: DropdownOption<string>[] = [
    { value: "a", label: "Alpha", group: "Yours", hint: "40 cards" },
    { value: "b", label: "Beta", group: "Yours" },
    { value: "k", label: "Kaiba", group: "Borrowed" },
    { value: "x", label: "Locked one", group: "Borrowed", disabled: true, hint: "Beat them" },
    { value: "z", label: "Zeta", group: "Borrowed" },
];
function setup(value = "a") {
    const onChange = jest.fn();
    render(<Dropdown label="Your deck" value={value} onChange={onChange} options={OPTIONS} />);
    return { onChange, field: screen.getByRole("combobox", { name: "Your deck" }) };
}

describe("Dropdown", () => {
    beforeAll(() => { Element.prototype.scrollIntoView = jest.fn(); });

    it("shows the choice, and opens a list with headings, the choice marked", () => {
        const { field } = setup();
        expect(field).toHaveTextContent("Alpha 40 cards");
        expect(screen.queryByRole("listbox")).toBeNull();
        fireEvent.click(field);
        expect(field).toHaveAttribute("aria-expanded", "true");
        expect(screen.getAllByRole("option")).toHaveLength(5);
        expect(screen.getByRole("option", { name: /Alpha/ })).toHaveAttribute("aria-selected", "true");
        expect(screen.getByText("Yours")).toBeInTheDocument();
        expect(screen.getAllByText("Borrowed")).toHaveLength(1);
    });

    it("picks with a click and shuts; a locked row does neither", () => {
        const { field, onChange } = setup();
        fireEvent.click(field);
        fireEvent.click(screen.getByRole("option", { name: /Locked one/ }));
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.getByRole("listbox")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("option", { name: /Kaiba/ }));
        expect(onChange).toHaveBeenCalledWith("k");
        expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("works by keys: arrows skip a locked row, Enter picks, Escape shuts without picking", () => {
        const { field, onChange } = setup("k");
        fireEvent.keyDown(field, { key: "ArrowDown" });
        expect(screen.getByRole("listbox")).toBeInTheDocument();
        fireEvent.keyDown(field, { key: "ArrowDown" }); // over the locked one, to Zeta
        fireEvent.keyDown(field, { key: "Enter" });
        expect(onChange).toHaveBeenCalledWith("z");
        fireEvent.keyDown(field, { key: " " });
        fireEvent.keyDown(field, { key: "Home" });
        fireEvent.keyDown(field, { key: "Escape" });
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("goes to a name as it's typed, and shuts on a press outside", () => {
        const { field, onChange } = setup();
        fireEvent.click(field);
        fireEvent.keyDown(field, { key: "b" });
        fireEvent.keyDown(field, { key: "Enter" });
        expect(onChange).toHaveBeenCalledWith("b");
        fireEvent.click(field);
        fireEvent.pointerDown(document.body);
        expect(screen.queryByRole("listbox")).toBeNull();
    });
});
