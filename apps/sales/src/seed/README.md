# The designs the program starts with

`apps/sales/seed/<kind>/` has the designs: one file per design, or one with a list (the fields of an object, the texts). At
every start `loadSeed` puts them into the design store: new ones go in, ones that nobody changed are brought up to date,
one that a person changed stays as they left it, and one that a person deleted stays deleted.

A test loads them all and asks the App Builder's own checks about each.

Good to know:

- Paths are API names: `Who.Company`, `Owner.Alias`.
- `layout`: a related list is a ready one (`RelatedActivityList`) or the lookup that makes it (`Contact.AccountId`).
- `quickAction`: `Attendees` of a new event is not a field: it is the list of people, kept in `EventRelation`.
- `reportType`: `baseObject`, and `joins` through a lookup. Report columns are paths from the base object.
- `pageAssignment`: which page opens for an object in an app.
- A `text` is what `$Label.<name>` gives in formulas, automations and buttons.
