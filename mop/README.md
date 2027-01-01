# Syren Harbour Master Operating Plan

Syren Harbour Bar & Restaurant, 71 Water St, Woods Hole, MA 02543.

The Master Operating Plan (MOP) brings together the restaurant's operations, POS systems, kitchen menu and recipes, procedures, staff roles, and loyalty and merch plans.

## Files

| File | Contents | Supabase table |
| --- | --- | --- |
| `procedures.json` | Initial operating procedures and ordered steps | `public.syren_mop_procedures` |
| `kitchen-menu.json` | Kitchen dishes, prices, stations, and recipe placeholders | `public.syren_mop_recipes` |
| `staff.json` | Active SpotOn roster as of January 1, 2027 (names and roles only) | `public.syren_mop_staff` |
| `sections.json` | Overview of the six MOP sections | `public.syren_mop_sections` |

## Updating entries

- **`active`**: `true` means the entry is currently in use. Set it to `false` to retire an entry without deleting its history; set it back to `true` to restore it. The employee portal shows active entries by default and can also show all entries.
- **`sort_order`**: Entries appear in ascending numeric order. Initial values are spaced by 10 (10, 20, 30, ...), so a new entry can be inserted between two existing ones. Entries with the same order are sorted by ID.
- To add an entry, copy the structure of an existing one, give it a unique ID, and choose an appropriate position and status.
- **Recipes are placeholders.** Fill in verified ingredients, quantities, and preparation steps provided by the kitchen. Do not guess ingredients or allergen information.
- Never store passwords, PINs, private contact details, or pay information in this repository. **This GitHub repository and its GitHub Pages site are public.**

## Employee portal and synchronization

Employees sign in at `staff.html`. The portal reads current data from Supabase (project `oiousqgzqcjanikglkxl`) only after the server verifies the employee password. These GitHub files are an editable snapshot of the initial data. There is no automatic synchronization: when changing an entry, update both the corresponding GitHub file (through a pull request) and the matching Supabase table, and update the SpotOn staff snapshot when the roster changes.

Example: retire a procedure and change its order in Supabase:

```sql
update public.syren_mop_procedures
set active = false, sort_order = 60
where id = 1;
```

The initial opening, service, and closing checklists are drafts for management to review and complete with restaurant-specific details.

### Menu notes

- Dishes were taken from active food items in the custom POS, plus newly added SpotOn items. Beverages, bar items, merchandise, and open-price tickets are excluded.
- Cheese Sticks uses the SpotOn setting (Starters, $15.00). The custom POS lists Cheese Sticks under Appetizers at $10.00.
- Popcorn Chicken remains active in the custom POS but was deactivated in SpotOn in favor of Chicken Bites.
