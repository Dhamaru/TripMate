# TripMate in the Microsoft Store

The Store app is the live site in its own window, packed as an MSIX by
[PWABuilder](https://www.pwabuilder.com). It uses the web app manifest in
`vite.config.ts`. Microsoft signs Store apps, so installing one doesn't show the
"unknown publisher" warning that our own installer does.

## 1. Copy these from Partner Center

Sign in to [Partner Center](https://partner.microsoft.com/dashboard), then **Apps and games > New
product > MSIX or PWA app** and reserve the name **TripMate**. If it's taken, choose another and
use that name in step 2.

Then open the app, **Product management > Product identity**, and copy each value exactly:

| In Partner Center                         | Looks like                              | Goes into PWABuilder as    |
| ----------------------------------------- | --------------------------------------- | -------------------------- |
| `Package/Identity/Name`                   | `12345Name.TripMate`                    | **Package ID**             |
| `Package/Identity/Publisher`              | `CN=` and 36 characters, `CN=` included | **Publisher ID**           |
| `Package/Properties/PublisherDisplayName` | the publisher name you chose            | **Publisher display name** |
| the name you reserved                     | `TripMate`                              | **App name**               |

None of these is a secret: they are in every copy of the app. Don't copy the package SID, and
never share a password or key.

## 2. Make the package

At pwabuilder.com enter `https://tripmate-ylt6.onrender.com`, choose **Package for stores >
Windows > Generate package**, and fill in the four values above. Also set:

- **Version** `1.1.0`, classic package version `1.0.0`. Every later upload needs a higher version.
- **Icon** `https://tripmate-ylt6.onrender.com/pwa-512x512.png`
- **Language** English (United States)

In the zip, the `.msixbundle` and `.appxbundle` files are for the Store. The one with `sideload` in
its name is only for trying it on your own computer: the Store refuses it.

If it says "Failed to fetch", PWABuilder's Windows service is down. That has happened several times;
try again later. It isn't caused by our site.

## 3. Fill in the listing

| Partner Center asks for | Use                                                                         |
| ----------------------- | --------------------------------------------------------------------------- |
| Category                | Travel                                                                      |
| Privacy policy          | `https://tripmate-ylt6.onrender.com/privacy`                                |
| Support                 | `https://tripmate-ylt6.onrender.com/contact`                                |
| Description             | Start from `description` in the manifest                                    |
| Screenshots             | `client/public/screenshots/wide-*.png` (1366 x 768)                         |
| Age rating              | Answer the questions yourself: people can invite each other and share trips |

Submitting it is a person's decision. Nothing in this repo does it.

## 4. After it's live

- Web changes reach the Store app by themselves. Make a new package only when the name, icon or
  shortcuts change.
- The Store app is separate from the one people downloaded from `/download`. They sign in again, and
  maps saved in the old one stay there.
- Replace the Windows note on `/download` with the Store link.
