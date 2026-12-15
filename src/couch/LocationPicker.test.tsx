import { fireEvent, render, screen, within } from "@testing-library/react";
import catalogue from "../../public/data/weather/index.json";
import { getCities } from "../data/Cities";
import CouchLocationPicker from "./LocationPicker";

it("focuses Back when every city is unavailable, then restores the country row", () => {
  const city = { ...getCities()[0], country: "Canada" };
  render(
    <CouchLocationPicker
      cities={[city]}
      value={city}
      loading={false}
      isUnavailable={() => true}
      onChange={jest.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Location:/ }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: city.region }));
  fireEvent.click(dialog.getByRole("button", { name: "Canada" }));
  expect(
    dialog.getByRole("button", { name: /Unavailable offline/ }),
  ).toBeDisabled();
  const back = dialog.getByRole("button", { name: "Back" });
  expect(back).toHaveFocus();
  fireEvent.click(back);
  expect(dialog.getByRole("button", { name: "Canada" })).toHaveFocus();
});

it("browses to Bengaluru using its parenthesized Bangalore name", () => {
  const city = catalogue.cities.Bengaluru;
  const onChange = jest.fn();
  render(
    <CouchLocationPicker
      cities={[city]}
      value={city}
      loading={false}
      onChange={onChange}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Location: Bengaluru (Bangalore), India",
    }),
  );
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "South Asia" }));
  fireEvent.click(dialog.getByRole("button", { name: "India" }));
  fireEvent.click(
    dialog.getByRole("button", { name: "Bengaluru (Bangalore), India" }),
  );
  expect(onChange).toHaveBeenCalledWith(city);
});
