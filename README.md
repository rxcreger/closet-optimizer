# Wardrobe (MVP)

A static web app that lists 154 pieces from Becca's wardrobe, with category filters, search and an item page for each piece.

## Deploy on Vercel
1. Go to vercel.com/new and sign in.
2. Drag this `wardrobe` folder onto the page. If you see "Import Git Repository" instead, choose the option to deploy from your computer, or install the Vercel CLI and run `npx vercel` in this folder.
3. Framework preset: **Other**. There's no build command or output directory to set. Click **Deploy**.
4. Optional: add a subdomain such as `wardrobe.yourdomain.com` under Project → Settings → Domains.

## Install on iPhone
Open the site in Safari, then tap Share → **Add to Home Screen**. It opens full-screen like an app. Photos you've viewed are saved for offline use.

## Files
- `index.html`: the app (data inline)
- `img/`: one photo per piece (`w<n>.webp`, where n is the item's position in whering-closet.json)
- `manifest.webmanifest`, `icons/`, `sw.js`: what makes it installable

## Wishlist
The Wishlist tab is public and read-only; adding, editing and removing items needs the edit key. Items are saved by `/api/items` in the same `new_items` table and `closet-photos` bucket as new closet pieces (`supabase/new_items.sql`), with ids that start with `x`.

## Item photos
Signed in, Edit item on an item's photo redoes its background removal or replaces the photo. The new photo is saved by `/api/items` in the `new_items` table under `p` + the item's id (`pw52`), so the first photo is kept. No extra SQL.

Background removal is optional. A new piece, a wishlist item or a replaced photo keeps its background until the Remove background switch is turned on, or until Remove background is picked later in the image menu on the piece's page.

Clothes come back in the ghost mannequin look (3D shape, inside back showing) from the same single image; shoes, bags and accessories are only cut out. The page sends the piece's title so other garments in the photo are left out.

Redo background removal (on the photo in the Review item step, and in the image menu on a piece's page) sends the current cutout, the original photo when there is one, the picked reasons and a note to `/api/removebg` as `redo`. Each try is one generated image on the Gemini bill, saved or not.

The photo each cutout was made from is kept too, so later corrections can look at it. It is saved on upload, for wishlist items and on Replace item photo, at up to 1400 pixels. Originals can show a room or a person, so they go in a private bucket, `closet-originals`, which `/api/items` makes the first time and only opens for the edit key. Deleting a piece deletes its originals. Pieces added before this have none, and their corrections work from the cutout.

## Photo downloads
Photos in the `closet-photos` bucket are shown through Vercel's image service (`/_vercel/image`, set up under `images` in `vercel.json`): 640 pixels wide in lists, 1200 on the item page and outfit canvas. Vercel keeps each copy for 31 days and the service worker keeps it on the device, so Supabase's cached egress stays low. If the service fails, the page loads the stored photo directly. Editing a photo always uses the full-size file.

## Outfits
Add > Create Outfit opens the canvas. Outfits are public and read-only; making, editing and deleting them needs the edit key. They are saved by `/api/items` in the same `new_items` table and `closet-photos` bucket, with ids that start with `o`: the name and tags, where each piece sits on the canvas, and a picture of it. Its name, colors and tags can also be edited on the outfit's page, where Save changes sends them without a new picture. An outfit's colors follow its pieces until they are edited (`cf` marks that). Suggested names and tags come from the pieces' own tags, and from Gemini (`/api/removebg` with `outfit`) when `GEMINI_API_KEY` is set.

## Navigation
Phones get a bottom bar, desktops a side bar that is skinny until it is widened (the device remembers it). Both have Home, Closet (with the Closet, Outfits and Wishlist tabs), Insights and Settings, and an Add button when signed in. A link to a piece opens it over the Closet.

## Outfit recs, ratings and style rules
Home shows outfit recs to rate: Not for me, Like it or Love it. Signed in, new ones are made once a day when Home is opened (1 for today's weather, 3 for items that aren't in an outfit, 1 new combo; the numbers can be changed in Settings). `/api/removebg` with `stylist` asks Gemini for ideas in one text request, and the page checks each idea against the style rules, swaps items already used that day, and fills any gaps by itself, so recs also work without `GEMINI_API_KEY`. "Get more" is one more request, and so is each written rule (`rule`), which becomes an if/then rule to check before it is saved.

Every number behind the picks is in Settings when signed in: how many recs, items per outfit, the points each rating, weather, color and tag gives, and what the AI reads. They are listed in `SETS` in `index.html`; add new ones there rather than in the code that uses them. "See what the AI gets" shows the exact text of the next request.

Loved outfits are saved to Outfits; liked ones only when saved. Ratings that share a pattern 3 times (a setting) become suggested rules, once the day's recs are rated. An outfit can be hidden from visitors (`hd`).

Recs, ratings and rules are kept by `/api/items?stylist=1` (see `api/_stylist.js`) in a private bucket, `closet-stylist`, which is made the first time. Visitors see recs, ratings and the rules that are on, including their comments (except ones marked private before that toggle was removed). Preview deployments use their own file, and outfits saved from recs on a preview stay on that device, so trying things out never changes the live closet.

## Category, color, fabric, occasion, mood, tag, brand and size changes on every device
Changing an item's category, colors, fabric, occasions, moods, tags, brand or size saves it on the device right away, then sends it to `/api/categories`, `/api/colors`, `/api/fabrics`, `/api/occasions`, `/api/moods`, `/api/tags`, `/api/brands` or `/api/sizes`, which store it in Supabase so every device picks it up.

One-time setup:
1. Supabase: run `supabase/item_categories.sql`, `supabase/item_colors.sql` and `supabase/item_brands.sql` in the SQL Editor. If you set up categories before Swimwear was added, also run `supabase/add_swimwear.sql`. For subcategories and the Jumpsuits category, run `supabase/add_subcategories.sql` too. For tags and sizes, run `supabase/item_tags_sizes.sql`; for fabric, run `supabase/item_fabrics.sql`; for occasion and mood, run `supabase/item_occasions_moods.sql`.
2. Vercel → Project → Settings → Environment Variables: add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API) and `CLOSET_EDIT_KEY` (any long passphrase you choose). Redeploy.
3. On each device, the first change asks for the edit key once.

Until this is set up, changes stay on the device they were made on.
