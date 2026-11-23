import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as IdentityModule from "@/lib/api/identity";
import { IdentityApiError, type Address } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  listAddresses: vi.fn(),
  createAddress: vi.fn(),
  updateAddress: vi.fn(),
  deleteAddress: vi.fn(),
  geocode: vi.fn(),
  lookupPincode: vi.fn(),
  mapFails: false,
}));

vi.mock("@/lib/api/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  identityApi: api,
}));

// The real map needs WebGL; the form only depends on this small contract.
vi.mock("./address-map-lazy", () => ({
  LazyAddressMap: ({
    onPick,
    onError,
    latitude,
    longitude,
  }: {
    onPick: (lat: number, lng: number) => void;
    onError: () => void;
    latitude: number | null;
    longitude: number | null;
  }) => {
    if (api.mapFails) {
      queueMicrotask(onError);
      return null;
    }
    return (
      <div data-testid="map" data-lat={latitude ?? ""} data-lng={longitude ?? ""}>
        <button type="button" onClick={() => onPick(28.61391234, 77.20899999)}>
          fake map click
        </button>
      </div>
    );
  },
}));

import { AddressesManager } from "./addresses-manager";

const home: Address = {
  id: "a1",
  label: "Home",
  line1: "12 Temple Road",
  line2: "Flat 4",
  landmark: "Shiv Mandir",
  city: "Varanasi",
  state: "Uttar Pradesh",
  pincode: "221001",
  latitude: 25.3176,
  longitude: 82.9739,
  isDefault: true,
  createdAt: "2026-11-01T00:00:00Z",
};
const office: Address = {
  ...home,
  id: "a2",
  label: "Office",
  line2: null,
  landmark: null,
  latitude: null,
  longitude: null,
  isDefault: false,
};

const PINCODES: Record<string, IdentityModule.PincodeInfo> = {
  "211001": {
    pincode: "211001",
    state: "Uttar Pradesh",
    district: "Prayagraj",
    places: ["Allahabad Hc", "Prayagraj"],
    source: "indiapost",
  },
  "221001": {
    pincode: "221001",
    state: "Uttar Pradesh",
    district: "Varanasi",
    places: ["Varanasi", "Varanasi Bhu"],
    source: "indiapost",
  },
  "411001": {
    pincode: "411001",
    state: "Maharashtra",
    district: "Pune",
    places: ["Camp", "Pune", "Pune Gpo"],
    source: "cache",
  },
};

const notFoundResult = {
  found: false,
  latitude: null,
  longitude: null,
  precision: null,
  approximate: false,
  confidence: null,
  matchedTitle: null,
};
const foundResult = {
  found: true,
  latitude: 18.5171,
  longitude: 73.87907,
  precision: "address" as const,
  approximate: false,
  confidence: 0.99,
  matchedTitle: "18 Mahatma Gandhi Road, Camp, Pune 411001, India",
};

beforeEach(() => {
  api.mapFails = false;
  api.listAddresses.mockReset().mockResolvedValue([home, office]);
  api.createAddress.mockReset().mockResolvedValue(office);
  api.updateAddress.mockReset().mockResolvedValue(office);
  api.deleteAddress.mockReset().mockResolvedValue(undefined);
  api.geocode.mockReset().mockResolvedValue(notFoundResult);
  api.lookupPincode.mockReset().mockImplementation(async (pin: string) => {
    const hit = PINCODES[pin];
    if (!hit) {
      throw new IdentityApiError({
        status: 404,
        code: "PINCODE_NOT_FOUND",
        message: "x",
      });
    }
    return hit;
  });
});

/** Types the PIN code, waits for its places to load, then picks the city from the dropdown. */
async function choosePlace(
  user: ReturnType<typeof userEvent.setup>,
  pin: string,
  city: string,
) {
  await user.type(screen.getByLabelText(/^PIN code/), pin);
  await screen.findByRole("option", { name: city });
  await user.selectOptions(screen.getByLabelText(/^City/), city);
}

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("radio", { name: "Other" }));
  await user.type(screen.getByLabelText(/^Address name/), "Farm");
  await user.type(screen.getByLabelText(/^Address line 1/), "Plot 9, Ganga Ghat Road");
  await choosePlace(user, "211001", "Prayagraj");
}

describe("AddressesManager list", () => {
  it("shows a loading state, then the addresses with the default flagged", async () => {
    renderWithIntl(<AddressesManager />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    const list = await screen.findByRole("list", { name: "Saved addresses" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("Home")).toBeInTheDocument();
    expect(within(items[0]).getByText("Default")).toBeInTheDocument();
    expect(within(items[0]).getByText(/Near Shiv Mandir/)).toBeInTheDocument();
    expect(
      within(items[0]).queryByRole("button", { name: /set .* as default/i }),
    ).toBeNull();
    expect(
      within(items[1]).getByRole("button", { name: "Set Office as default" }),
    ).toBeVisible();
    expect(screen.getByText("2 of 20 saved")).toBeInTheDocument();
  });

  it("shows an empty state with the add button", async () => {
    api.listAddresses.mockResolvedValue([]);
    renderWithIntl(<AddressesManager />);
    expect(await screen.findByText("No addresses yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add address" })).toBeEnabled();
  });

  it("shows a translated error with retry when loading fails", async () => {
    api.listAddresses
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "offline" }),
      )
      .mockResolvedValueOnce([home]);
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn.t reach the server/i,
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Home")).toBeInTheDocument();
  });

  it("disables adding at the 20 address limit and explains why", async () => {
    api.listAddresses.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({
        ...office,
        id: `a${i}`,
        label: `Addr ${i}`,
      })),
    );
    renderWithIntl(<AddressesManager />);
    expect(await screen.findByText("20 of 20 saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add address" })).toBeDisabled();
    expect(screen.getByText(/reached the limit of 20 addresses/i)).toBeInTheDocument();
  });
});

describe("AddressesManager add", () => {
  it("moves focus into the form, validates required fields and focuses the first error", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    expect(screen.getByRole("heading", { name: "Add an address" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Save address" }));
    // Home is preselected, so the label is fine; address line 1 and the PIN code are free text.
    expect(await screen.findAllByText("This field is required.")).toHaveLength(2);
    expect(screen.getByText("Select a state from the list.")).toBeInTheDocument();
    expect(
      screen.getByText("Select a city or village from the list."),
    ).toBeInTheDocument();
    expect(screen.getByText("Please fix the highlighted fields.")).toBeInTheDocument();
    // The PIN code comes first in the form, so it is the first invalid field.
    await waitFor(() => expect(screen.getByLabelText(/^PIN code/)).toHaveFocus());
    expect(screen.getByLabelText(/^PIN code/)).toHaveAttribute("aria-invalid", "true");
    expect(api.createAddress).not.toHaveBeenCalled();
  });

  it("offers Home, Office and Other, with Home preselected and no free-text field until Other", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    const group = screen.getByRole("group", { name: "Address type" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "Home" })).toBeChecked();
    expect(screen.queryByLabelText(/^Address name/)).toBeNull();

    await user.click(screen.getByRole("radio", { name: "Other" }));
    const custom = screen.getByLabelText(/^Address name/);
    expect(custom).toBeInTheDocument();
    await waitFor(() => expect(custom).toHaveFocus());

    await user.click(screen.getByRole("radio", { name: "Office" }));
    expect(screen.queryByLabelText(/^Address name/)).toBeNull();
  });

  it("requires a name once Other is chosen", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await user.click(screen.getByRole("radio", { name: "Other" }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findAllByText("This field is required.")).toHaveLength(3);
    // The address name sits above the PIN code, so it is the first invalid field.
    await waitFor(() => expect(screen.getByLabelText(/^Address name/)).toHaveFocus());
    expect(screen.getByLabelText(/^Address name/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(api.createAddress).not.toHaveBeenCalled();
  });

  it.each([
    ["Home", "Home"],
    ["Office", "Office"],
  ])(
    "saves the %s radio as the label %s without typing a name",
    async (radio, expected) => {
      const user = userEvent.setup();
      renderWithIntl(<AddressesManager />);
      await user.click(await screen.findByRole("button", { name: "Add address" }));
      await user.click(screen.getByRole("radio", { name: radio }));
      await user.type(
        screen.getByLabelText(/^Address line 1/),
        "Plot 9, Ganga Ghat Road",
      );
      await choosePlace(user, "211001", "Prayagraj");
      await user.click(screen.getByRole("button", { name: "Save address" }));
      await waitFor(() => expect(api.createAddress).toHaveBeenCalledTimes(1));
      expect(api.createAddress.mock.calls[0][0]).toMatchObject({ label: expected });
    },
  );

  it("rejects a bad pincode (leading zero / wrong length) before calling the API", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    const pin = screen.getByLabelText(/^PIN code/);
    await user.clear(pin);
    await user.type(pin, "012345");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByText(/valid 6-digit PIN code/i)).toBeInTheDocument();
    expect(api.createAddress).not.toHaveBeenCalled();
    await user.clear(pin);
    await user.type(pin, "12345");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByText(/valid 6-digit PIN code/i)).toBeInTheDocument();
  });

  it("requires latitude and longitude together and checks their ranges", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    await user.type(screen.getByLabelText("Latitude"), "28.6");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByText(/both latitude and longitude/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Longitude"), "181");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(
      await screen.findByText(/Longitude must be a number from -180 to 180/),
    ).toBeInTheDocument();
    expect(api.createAddress).not.toHaveBeenCalled();
  });

  it("saves a valid address, refreshes the list, announces success and restores focus", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Save address" }));

    await waitFor(() => expect(api.createAddress).toHaveBeenCalledTimes(1));
    expect(api.createAddress.mock.calls[0][0]).toEqual({
      label: "Farm",
      line1: "Plot 9, Ganga Ghat Road",
      line2: null,
      landmark: null,
      city: "Prayagraj",
      state: "Uttar Pradesh",
      pincode: "211001",
      latitude: null,
      longitude: null,
      isDefault: false,
    });
    expect(await screen.findByText("Address added.")).toBeInTheDocument();
    expect(api.listAddresses).toHaveBeenCalledTimes(2); // initial + refresh
    expect(screen.queryByRole("heading", { name: "Add an address" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add address" })).toHaveFocus(),
    );
  });

  it("the first address defaults to default", async () => {
    api.listAddresses.mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    expect(screen.getByRole("checkbox", { name: /default address/i })).toBeChecked();
  });

  it("a map click fills the coordinate fields and is sent to the API", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue("28.613912");
    expect(screen.getByLabelText("Longitude")).toHaveValue("77.209");
    expect(screen.getByTestId("map")).toHaveAttribute("data-lat", "28.613912");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(api.createAddress).toHaveBeenCalled());
    expect(api.createAddress.mock.calls[0][0]).toMatchObject({
      latitude: 28.613912,
      longitude: 77.209,
    });
  });

  it("can remove the pin", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    await user.click(screen.getByRole("button", { name: "Remove pin" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue("");
    expect(screen.getByLabelText("Longitude")).toHaveValue("");
  });

  it("falls back to text-only entry when the map fails", async () => {
    api.mapFails = true;
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    expect(await screen.findByText(/map couldn.t load/i)).toBeInTheDocument();
    expect(screen.queryByTestId("map")).toBeNull();
    // The coordinates can still be typed and are submitted.
    await fillValid(user);
    await user.type(screen.getByLabelText("Latitude"), "26.8467");
    await user.type(screen.getByLabelText("Longitude"), "80.9462");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(api.createAddress).toHaveBeenCalled());
    expect(api.createAddress.mock.calls[0][0]).toMatchObject({
      latitude: 26.8467,
      longitude: 80.9462,
    });
  });

  it("keeps the form open and shows a translated error when the API refuses", async () => {
    api.createAddress.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "ADDRESS_LIMIT", message: "limit" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(
      await screen.findByText(/maximum number of saved addresses/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Add an address" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Address name/)).toHaveValue("Farm"); // nothing lost
  });

  it("shows server-side field errors from VALIDATION_ERROR details inline", async () => {
    api.createAddress.mockRejectedValue(
      new IdentityApiError({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "bad",
        details: { pincode: "Pincode not serviceable" },
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByText("Pincode not serviceable")).toBeInTheDocument();
    expect(screen.getByLabelText(/^PIN code/)).toHaveAttribute("aria-invalid", "true");
  });

  it("cancel closes the form and returns focus to the button that opened it", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Add an address" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add address" })).toHaveFocus(),
    );
  });
});

describe("AddressesManager edit, default and delete", () => {
  it("opens a custom-named address on Other with its name filled in", async () => {
    api.listAddresses.mockResolvedValue([{ ...office, label: "Farm", isDefault: false }]);
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Edit Farm" }));
    expect(screen.getByRole("radio", { name: "Other" })).toBeChecked();
    expect(screen.getByLabelText(/^Address name/)).toHaveValue("Farm");
  });

  it("edits an address with its values prefilled", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Edit Home" }));
    expect(screen.getByRole("heading", { name: "Edit address" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Home" })).toBeChecked();
    expect(screen.queryByLabelText(/^Address name/)).toBeNull();
    expect(screen.getByLabelText("Latitude")).toHaveValue("25.3176");
    // The current default cannot be un-defaulted from here.
    expect(screen.getByRole("checkbox", { name: /default address/i })).toBeDisabled();

    // The saved city is selected and the PIN code's places are offered.
    const city = screen.getByLabelText(/^City/);
    expect(city).toHaveValue("Varanasi");
    await user.selectOptions(city, "Varanasi Bhu");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateAddress).toHaveBeenCalledTimes(1));
    expect(api.updateAddress.mock.calls[0][0]).toBe("a1");
    expect(api.updateAddress.mock.calls[0][1]).toMatchObject({
      city: "Varanasi Bhu",
      label: "Home",
    });
    expect(await screen.findByText("Address updated.")).toBeInTheDocument();
  });

  it("sets another address as the default", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(
      await screen.findByRole("button", { name: "Set Office as default" }),
    );
    await waitFor(() =>
      expect(api.updateAddress).toHaveBeenCalledWith("a2", { isDefault: true }),
    );
    expect(await screen.findByText("Default address updated.")).toBeInTheDocument();
  });

  it("asks for confirmation before deleting, and can be cancelled", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Delete Office" }));
    expect(screen.getByText("Delete the address Office?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(api.deleteAddress).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete Office" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.deleteAddress).toHaveBeenCalledWith("a2"));
    expect(await screen.findByText("Address deleted.")).toBeInTheDocument();
  });

  it("shows an inline error and keeps the address when delete fails", async () => {
    api.deleteAddress.mockRejectedValue(
      new IdentityApiError({ status: 404, code: "ADDRESS_NOT_FOUND", message: "gone" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Delete Office" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByText("That address no longer exists.")).toBeInTheDocument();
    expect(screen.getByText("Office")).toBeInTheDocument();
  });
});

describe("AddressesManager address lookup", () => {
  const SLOW = { timeout: 4000 };

  async function openAdd(user: ReturnType<typeof userEvent.setup>) {
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
  }
  async function typeAddress(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/^Address line 1/), "12 MG Road");
    await choosePlace(user, "411001", "Pune");
  }

  it("places the pin and fills latitude and longitude from the typed address", async () => {
    api.geocode.mockResolvedValue(foundResult);
    const user = userEvent.setup();
    await openAdd(user);
    await typeAddress(user);
    await waitFor(
      () => expect(screen.getByLabelText("Latitude")).toHaveValue("18.5171"),
      SLOW,
    );
    expect(screen.getByLabelText("Longitude")).toHaveValue("73.87907");
    expect(screen.getByTestId("map")).toHaveAttribute("data-lat", "18.5171");
    expect(screen.getByText(/Pin placed from your address/)).toBeInTheDocument();
    expect(api.geocode).toHaveBeenCalledTimes(1);
    expect(api.geocode).toHaveBeenCalledWith({
      line1: "12 MG Road",
      line2: null,
      landmark: null,
      city: "Pune",
      state: "Maharashtra",
      pincode: "411001",
    });
  });

  it("asks for the missing address parts and does not look up an incomplete address", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    expect(
      screen.getByText(/Fill in the address, city, state and PIN code/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Find my address on the map" }),
    ).toBeDisabled();
    await user.type(screen.getByLabelText(/^Address line 1/), "12 MG Road");
    await new Promise((r) => setTimeout(r, 1200));
    expect(api.geocode).not.toHaveBeenCalled();
  });

  it("tells the user to adjust the pin when only the area was found", async () => {
    api.geocode.mockResolvedValue({
      ...foundResult,
      precision: "area",
      approximate: true,
    });
    const user = userEvent.setup();
    await openAdd(user);
    await typeAddress(user);
    expect(
      await screen.findByText(/found the area but not the exact spot/i, {}, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Latitude")).toHaveValue("18.5171");
  });

  it("says so and leaves the pin alone when the address is not found", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await typeAddress(user);
    expect(
      await screen.findByText(/couldn.t find this address on the map/i, {}, SLOW),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Latitude")).toHaveValue("");
  });

  it("never overrides a pin the user placed by hand", async () => {
    api.geocode.mockResolvedValue(foundResult);
    const user = userEvent.setup();
    await openAdd(user);
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    await typeAddress(user);
    await new Promise((r) => setTimeout(r, 1300));
    expect(api.geocode).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Latitude")).toHaveValue("28.613912");
  });

  it("does not let a slow lookup overwrite a pin placed while it was running", async () => {
    let finish: (v: typeof foundResult) => void = () => {};
    api.geocode.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    await openAdd(user);
    await typeAddress(user);
    await waitFor(() => expect(api.geocode).toHaveBeenCalled(), SLOW);
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    finish(foundResult);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByLabelText("Latitude")).toHaveValue("28.613912");
  });

  it("the button looks the address up again and replaces a hand-placed pin", async () => {
    api.geocode.mockResolvedValue(foundResult);
    const user = userEvent.setup();
    await openAdd(user);
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    await typeAddress(user);
    await user.click(screen.getByRole("button", { name: "Find my address on the map" }));
    await waitFor(() => expect(screen.getByLabelText("Latitude")).toHaveValue("18.5171"));
    expect(api.geocode).toHaveBeenCalledTimes(1);
  });

  it("stops asking and keeps manual placement when lookup is not configured", async () => {
    api.geocode.mockRejectedValue(
      new IdentityApiError({
        status: 503,
        code: "GEOCODING_NOT_CONFIGURED",
        message: "x",
      }),
    );
    const user = userEvent.setup();
    await openAdd(user);
    await typeAddress(user);
    expect(
      await screen.findByText(/Address lookup isn.t available right now/i, {}, SLOW),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Landmark/), "Near the park");
    await new Promise((r) => setTimeout(r, 1300));
    expect(api.geocode).toHaveBeenCalledTimes(1);
    // The pin can still be placed by hand and the address saved.
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue("28.613912");
  });

  it("does not auto-move the saved pin of an address being edited", async () => {
    api.geocode.mockResolvedValue(foundResult);
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Edit Home" }));
    await user.type(screen.getByLabelText(/^Landmark/), " gate");
    await new Promise((r) => setTimeout(r, 1300));
    expect(api.geocode).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Latitude")).toHaveValue("25.3176");
  });
});

describe("AddressesManager state and city dropdowns", () => {
  async function openAdd(user: ReturnType<typeof userEvent.setup>) {
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
  }

  it("makes State and City / Village dropdowns, so nothing can be typed freely", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    expect(screen.getByLabelText(/^State/).tagName).toBe("SELECT");
    expect(screen.getByLabelText(/^City/).tagName).toBe("SELECT");
    const states = within(screen.getByLabelText(/^State/)).getAllByRole("option");
    expect(states).toHaveLength(37); // placeholder + 28 states + 8 union territories
    expect(screen.getByRole("option", { name: "Maharashtra" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Ladakh" })).toBeInTheDocument();
  });

  it("keeps City / Village disabled until a PIN code has been looked up", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    expect(screen.getByLabelText(/^City/)).toBeDisabled();
    expect(
      screen.getByRole("option", { name: "Enter your PIN code first" }),
    ).toBeInTheDocument();
    expect(api.lookupPincode).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^PIN code/), "4110");
    expect(api.lookupPincode).not.toHaveBeenCalled(); // not until all six digits are in
  });

  it("offers the places of the PIN code and fills in its state", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await user.type(screen.getByLabelText(/^PIN code/), "411001");
    await screen.findByRole("option", { name: "Pune Gpo" });
    expect(api.lookupPincode).toHaveBeenCalledWith("411001");
    expect(screen.getByLabelText(/^State/)).toHaveValue("Maharashtra");
    expect(screen.getByLabelText(/^City/)).toBeEnabled();
    expect(screen.getByLabelText(/^City/)).toHaveValue(""); // never chosen for the user
    const cities = within(screen.getByLabelText(/^City/))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(cities).toEqual(["Select city or village", "Camp", "Pune", "Pune Gpo"]);
  });

  it("does not overwrite a state the user already chose, and flags the mismatch", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await user.selectOptions(screen.getByLabelText(/^State/), "Kerala");
    await user.type(screen.getByLabelText(/^PIN code/), "411001");
    await screen.findByRole("option", { name: "Pune Gpo" });
    expect(screen.getByLabelText(/^State/)).toHaveValue("Kerala");
    expect(
      await screen.findByText(/This PIN code is in Maharashtra/),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/^City/), "Pune");
    await user.type(screen.getByLabelText(/^Address line 1/), "12 MG Road");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(
      await screen.findByText("Please fix the highlighted fields."),
    ).toBeInTheDocument();
    expect(api.createAddress).not.toHaveBeenCalled();
  });

  it("clears the chosen city when the PIN code changes to one with other places", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await choosePlace(user, "411001", "Pune");
    expect(screen.getByLabelText(/^City/)).toHaveValue("Pune");
    const pin = screen.getByLabelText(/^PIN code/);
    await user.clear(pin);
    await user.type(pin, "211001");
    await screen.findByRole("option", { name: "Prayagraj" });
    expect(screen.getByLabelText(/^City/)).toHaveValue("");
  });

  it("saves the selected state and city", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await user.type(screen.getByLabelText(/^Address line 1/), "12 MG Road");
    await choosePlace(user, "411001", "Camp");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(api.createAddress).toHaveBeenCalledTimes(1));
    expect(api.createAddress.mock.calls[0][0]).toMatchObject({
      city: "Camp",
      state: "Maharashtra",
      pincode: "411001",
    });
  });

  it("says so when the PIN code does not exist", async () => {
    const user = userEvent.setup();
    await openAdd(user);
    await user.type(screen.getByLabelText(/^PIN code/), "999999");
    expect(await screen.findByText(/couldn.t find this PIN code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^City/)).toBeDisabled();
  });

  it("offers a retry when the places cannot be loaded", async () => {
    api.lookupPincode.mockRejectedValueOnce(
      new IdentityApiError({
        status: 502,
        code: "PINCODE_LOOKUP_UNAVAILABLE",
        message: "x",
      }),
    );
    const user = userEvent.setup();
    await openAdd(user);
    await user.type(screen.getByLabelText(/^PIN code/), "411001");
    expect(await screen.findByText(/couldn.t load the places/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: "Pune Gpo" })).toBeInTheDocument();
    expect(api.lookupPincode).toHaveBeenCalledTimes(2);
  });

  it("keeps the saved city of an address visible when editing, even before places load", async () => {
    const user = userEvent.setup();
    renderWithIntl(<AddressesManager />);
    await user.click(await screen.findByRole("button", { name: "Edit Home" }));
    expect(screen.getByLabelText(/^State/)).toHaveValue("Uttar Pradesh");
    expect(screen.getByLabelText(/^City/)).toHaveValue("Varanasi");
  });
});
