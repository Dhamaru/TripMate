import { describe, it, expect } from "vitest";
import { FUNERAL, HAND_PICKED } from "@shared/handPicked";
import { destinationPhoto } from "@/lib/destinationPhoto";

describe("hand-picked photos", () => {
  it.each(HAND_PICKED)("%s has a credited photo", (place) => {
    expect(destinationPhoto(place)).toMatchObject({
      author: expect.stringMatching(/\S/),
      license: expect.stringMatching(/^(CC BY|CC0|Public domain)/),
      sourceUrl: expect.stringContaining("https://commons.wikimedia.org/wiki/File:"),
    });
  });

  it.each([
    ["Puducherry, India", "Pondicherry"],
    ["Udhagamandalam, Tamil Nadu", "Ooty"],
    ["Banaras", "Varanasi"],
    ["Kashi, Uttar Pradesh", "Varanasi"],
    ["Hydrabad", "Hyderabad"],
    ["Hyderbad, Telangana", "Hyderabad"],
    ["Haidarabad", "Hyderabad"],
    ["Bombay", "Mumbai"],
    ["New Delhi, India", "Delhi"],
    ["Bangalore, Karnataka", "Bengaluru"],
    ["Madras", "Chennai"],
    ["Bezawada", "Vijayawada"],
    ["Vizag", "Visakhapatnam"],
    ["Vishakapatnam", "Visakhapatnam"],
    ["Paris, France", "Paris"],
    ["Bali, Indonesia", "Bali"],
    ["Agra and Jaipur", "Agra"],
    ["Jaipur, Agra, Delhi", "Jaipur"],
  ])("%s gets the photo of %s", (name, place) => {
    expect(destinationPhoto(name)).toBe(destinationPhoto(place));
    expect(destinationPhoto(name)).not.toBeNull();
  });

  it("tells cremations and funerals from tombs and mountains", () => {
    for (const text of ["Ghats,_Cremation_ceremony.jpg", "Funeral procession", "File:Pyre_at_dusk"])
      expect(FUNERAL.test(text)).toBe(true);
    for (const text of [
      "Humayun's Tomb",
      "Taj Mahal mausoleum",
      "Pyrenees",
      "Manikarnika of Jhansi",
      "Dashashwamedh Ghat",
    ])
      expect(FUNERAL.test(text)).toBe(false);
  });

  it("leaves other places alone", () => {
    for (const place of [
      "Uttarkashi",
      "Goalpara",
      "Hyderabad, Sindh, Pakistan",
      "Agrakhal",
      "Paris, Texas",
      "London, Ontario, Canada",
      "Bali, Rajasthan",
    ])
      expect(destinationPhoto(place)).toBeNull();
  });
});
