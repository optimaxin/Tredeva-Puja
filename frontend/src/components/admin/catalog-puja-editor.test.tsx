import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as CatalogModule from "@/lib/api/admin-catalog";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { makeApi, puja, taxon } from "./catalog-test-utils";

const api = vi.hoisted(() => ({}) as ReturnType<typeof makeApi>);
vi.mock("@/lib/api/admin-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogModule>()),
  adminCatalogApi: api,
}));

import { PujaEditor } from "./catalog-puja-editor";

const categories = [taxon(), taxon({ id: "c2", slug: "festivals", nameEn: "Festivals" })];
const deities = [taxon({ id: "d1", slug: "ganesha", nameEn: "Ganesha" })];

function setup(
  initial: ReturnType<typeof puja> | null,
  over: Record<string, unknown> = {},
) {
  const props = {
    puja: initial,
    categories,
    deities,
    onBack: vi.fn(),
    onCreated: vi.fn(),
    onChanged: vi.fn(),
    ...over,
  };
  const user = userEvent.setup({ applyAccept: false });
  renderWithIntl(<PujaEditor {...props} />);
  return { user, props };
}

beforeEach(() => {
  Object.assign(api, makeApi());
});

describe("PujaEditor: create", () => {
  it("shows required-field errors and does not call the API", async () => {
    const { user } = setup(null);
    await user.click(screen.getByRole("button", { name: "Create puja" }));
    expect(screen.getByText("Enter a short name.")).toBeInTheDocument();
    expect(screen.getByText("Enter the English name.")).toBeInTheDocument();
    expect(screen.getByText("Enter the Hindi name.")).toBeInTheDocument();
    expect(api.pujas.create).not.toHaveBeenCalled();
    // errors are tied to their fields
    expect(screen.getByLabelText(/Short name/)).toBeInvalid();
  });

  it("creates with the basic fields and hands the saved puja to onCreated", async () => {
    const created = puja({ id: "new1" });
    api.pujas.create.mockResolvedValue(created);
    const { user, props } = setup(null);
    await user.type(screen.getByLabelText(/Short name/), "ganesh-puja");
    await user.type(screen.getByLabelText(/Name \(English\)/), "Ganesh Puja");
    await user.type(screen.getByLabelText(/Name \(Hindi\)/), "गणेश पूजा");
    await user.selectOptions(screen.getByLabelText("Category"), "c2");
    await user.click(screen.getByRole("button", { name: "Create puja" }));
    await waitFor(() => expect(props.onCreated).toHaveBeenCalledWith(created));
    expect(api.pujas.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "ganesh-puja",
        nameEn: "Ganesh Puja",
        nameHi: "गणेश पूजा",
        categoryId: "c2",
        deityId: null,
      }),
    );
    expect(api.pujas.setModes).not.toHaveBeenCalled();
  });

  it("explains SLUG_TAKEN on the slug field", async () => {
    api.pujas.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "SLUG_TAKEN", message: "x" }),
    );
    const { user } = setup(null);
    await user.type(screen.getByLabelText(/Short name/), "taken");
    await user.type(screen.getByLabelText(/Name \(English\)/), "A");
    await user.type(screen.getByLabelText(/Name \(Hindi\)/), "अ");
    await user.click(screen.getByRole("button", { name: "Create puja" }));
    expect(
      await screen.findByText("That short name is already used. Choose another."),
    ).toBeInTheDocument();
  });

  it("offers the image only after the first save, and no publish buttons yet", () => {
    setup(null);
    expect(
      screen.getByText("Save first, then you can add a picture."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
  });
});

describe("PujaEditor: edit", () => {
  it("saves fields, then replaces modes (rupees to paise) and aliases only when changed", async () => {
    const saved = puja({
      modes: [{ mode: "online", durationMinutes: 60, basePricePaise: 149900 }],
      aliases: ["ganesha puja"],
    });
    api.pujas.update.mockResolvedValue(puja());
    api.pujas.setModes.mockResolvedValue([]);
    api.pujas.setAliases.mockResolvedValue([]);
    api.pujas.get.mockResolvedValue(saved);
    const { user, props } = setup(puja());

    await user.click(screen.getByRole("checkbox", { name: "Live video is available" }));
    // the duration is asked for explicitly: pick the 1 hr quick option for the live-video mode
    await user.click(screen.getAllByRole("button", { name: "1 hr" })[1]!);
    await user.type(screen.getAllByLabelText(/Base price/)[1]!, "1,499");
    await user.type(
      screen.getByLabelText("Add a search spelling"),
      "ganesha puja{Enter}",
    );
    // Enter inside the alias box adds the chip and does not submit the form
    expect(api.pujas.update).not.toHaveBeenCalled();
    expect(screen.getByText("ganesha puja")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.pujas.get).toHaveBeenCalledWith("p1"));
    expect(api.pujas.update).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ slug: "ganesh-puja" }),
    );
    expect(api.pujas.setModes).toHaveBeenCalledWith("p1", [
      { mode: "online", durationMinutes: 60, basePricePaise: 149900 },
    ]);
    expect(api.pujas.setAliases).toHaveBeenCalledWith("p1", ["ganesha puja"]);
    expect(props.onChanged).toHaveBeenCalled();
    expect(await screen.findByText("“Ganesh Puja” was saved.")).toBeInTheDocument();
  });

  it("does not touch modes or aliases when only a name changed", async () => {
    api.pujas.update.mockResolvedValue(puja());
    api.pujas.get.mockResolvedValue(puja({ nameEn: "Ganesh Puja 2" }));
    const { user } = setup(puja());
    await user.type(screen.getByLabelText(/Name \(English\)/), " 2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.pujas.get).toHaveBeenCalled());
    expect(api.pujas.setModes).not.toHaveBeenCalled();
    expect(api.pujas.setAliases).not.toHaveBeenCalled();
  });

  it("blocks an invalid price or duration on an offered mode", async () => {
    const { user } = setup(puja());
    await user.click(
      screen.getByRole("checkbox", { name: "Pandit visits is available" }),
    );
    const duration = screen.getAllByLabelText(/How long is this puja/)[0]!;
    await user.clear(duration);
    await user.type(duration, "5");
    await user.type(screen.getAllByLabelText(/Base price/)[0]!, "12.345");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      screen.getByText("Enter a whole number of minutes between 15 and 1440."),
    ).toBeInTheDocument();
    expect(api.pujas.update).not.toHaveBeenCalled();
  });

  it("warns when the short name of a puja is changed", async () => {
    const { user } = setup(puja({ status: "published" }));
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Short name/), "-new");
    expect(screen.getByRole("note")).toHaveTextContent(/old address keeps forwarding/);
  });

  it("adds and removes FAQ rows, and rejects a half-filled one", async () => {
    const { user } = setup(puja());
    await user.click(screen.getByRole("button", { name: "Add a question" }));
    await user.type(screen.getByLabelText("Question (English)"), "How long?");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      screen.getByText(
        "Fill in the question and answer in both languages, or remove this row.",
      ),
    ).toBeInTheDocument();
    expect(api.pujas.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove question 1" }));
    expect(screen.getByText("No questions yet.")).toBeInTheDocument();
  });

  it("lists benefits one row at a time", async () => {
    const { user } = setup(puja({ benefitsEn: ["Calm"] }));
    expect(screen.getByLabelText("Benefits (English), row 1")).toHaveValue("Calm");
    await user.click(
      screen.getByRole("button", { name: /Add a row.*Benefits \(Hindi\)/ }),
    );
    expect(screen.getByLabelText("Benefits (Hindi), row 1")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Remove Benefits (English), row 1" }),
    );
    expect(screen.queryByLabelText("Benefits (English), row 1")).not.toBeInTheDocument();
  });
});

describe("PujaEditor: publishing", () => {
  it("publishes a saved puja and shows the new status", async () => {
    api.pujas.publish.mockResolvedValue(puja({ status: "published" }));
    const { user, props } = setup(puja());
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(api.pujas.publish).toHaveBeenCalledWith("p1");
    expect(
      await screen.findByText("“Ganesh Puja” is now published."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeInTheDocument();
    expect(props.onChanged).toHaveBeenCalled();
  });

  it("lists what is missing when the API refuses to publish", async () => {
    api.pujas.publish.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "PUBLISH_REQUIREMENTS_UNMET",
        message: "x",
        details: { missing: ["pricedMode", "shortDescriptionHi", "somethingNew"] },
      }),
    );
    const { user } = setup(puja());
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const alert = await screen.findByText(
      "This puja can’t be published yet. Still needed:",
    );
    const box = alert.closest("[role=alert]") as HTMLElement;
    expect(
      within(box).getByText("At least one way to book with a price"),
    ).toBeInTheDocument();
    expect(within(box).getByText("Hindi short description")).toBeInTheDocument();
    // an unknown key is shown as it came, never swallowed
    expect(within(box).getByText("somethingNew")).toBeInTheDocument();
  });

  it("disables publishing while there are unsaved edits", async () => {
    const { user } = setup(puja());
    expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled();
    await user.type(screen.getByLabelText(/Name \(English\)/), "x");
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    expect(
      screen.getByText("Save your changes before you publish or unpublish."),
    ).toBeInTheDocument();
  });

  it("asks before archiving", async () => {
    api.pujas.archive.mockResolvedValue(puja({ status: "archived" }));
    const { user } = setup(puja({ status: "published" }));
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(api.pujas.archive).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Yes, archive" }));
    expect(api.pujas.archive).toHaveBeenCalledWith("p1");
    expect(await screen.findByText("“Ganesh Puja” was archived.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
  });
});

describe("PujaEditor: image", () => {
  const png = () => new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });

  it("uploads a valid picture and shows the preview", async () => {
    api.pujas.uploadImage.mockResolvedValue({
      imageKey: "k.png",
      imageUrl: "https://img.test/k.png",
    });
    const { user } = setup(puja());
    await user.upload(screen.getByLabelText("Picture"), png());
    expect(api.pujas.uploadImage).toHaveBeenCalledWith("p1", expect.any(File));
    expect(await screen.findByAltText("Current picture")).toHaveAttribute(
      "src",
      "https://img.test/k.png",
    );
  });

  it("refuses a wrong type or an oversized file before sending", async () => {
    const { user } = setup(puja());
    const input = screen.getByLabelText("Picture");
    await user.upload(input, new File(["x"], "a.gif", { type: "image/gif" }));
    expect(screen.getByText("Choose a JPEG, PNG or WebP picture.")).toBeInTheDocument();
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    await user.upload(input, big);
    expect(
      screen.getByText("This picture is too large. The limit is 2 MB."),
    ).toBeInTheDocument();
    expect(api.pujas.uploadImage).not.toHaveBeenCalled();
  });

  it("says so when the server has no image storage", async () => {
    api.pujas.uploadImage.mockRejectedValue(
      new IdentityApiError({ status: 503, code: "STORAGE_NOT_CONFIGURED", message: "x" }),
    );
    const { user } = setup(puja());
    await user.upload(screen.getByLabelText("Picture"), png());
    expect(
      await screen.findByText("Picture upload isn’t set up on the server yet."),
    ).toBeInTheDocument();
  });
});

describe("PujaEditor: Hindi", () => {
  it("renders in Hindi with the same controls", () => {
    const user = userEvent.setup();
    void user;
    renderWithIntl(
      <PujaEditor
        puja={puja()}
        categories={categories}
        deities={deities}
        onBack={() => undefined}
        onCreated={() => undefined}
      />,
      { locale: "hi" },
    );
    expect(screen.getByRole("button", { name: "प्रकाशित करें" })).toBeInTheDocument();
    expect(screen.getByLabelText(/छोटा नाम/)).toBeInTheDocument();
  });
});
