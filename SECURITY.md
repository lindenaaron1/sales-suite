# Security

Please report a security problem privately: open the **Security and quality** tab of this repository on GitHub and choose
**Report a vulnerability**. Don't write about it in a public issue before it is fixed.

Say which version you use, what you did, and what happened. Never put real keys, passwords or people's data in a report.

Only the newest release gets fixes.

## What is known

For one person the installed program has no sign-in: whoever can start programs as you, or is signed in to the same computer
while it runs, can open it. The switch that lets a debugger look into its window program stays on; it helps only somebody who
can already start programs as you.

In a team everybody signs in with a password and a code from an authenticator app. Wrong tries wait, half an hour at most, and
strangers who guess at a name can slow that person down at a browser they have never used, never at one they have signed in with
before; [docs/API.md](docs/API.md) has the rules. A session that somebody left open reads and changes what its person may. What
lets somebody in for good asks for the password and a code again: a new person, an invitation, switching somebody on, another role,
manager or sign-in name, the sharing and a key for an AI program. For five minutes after a code was typed in a session it asks for
nothing more, but for a new admin, a reset and a key. The admins find a notice of such changes, and so does whoever they concern. Whoever can start programs on the main computer of an office, or has a shell on
the server, stands above the sign-in: they can read the data and give themself the sign-in of an admin (Help, "An admin can't
sign in…", or `reset-admin`). The other admins find a notice about it, and the activity log has a line. A backup holds the passwords
as slow hashes and the secrets of the authenticator apps beside their key: whoever has an old backup can work out everybody's
codes of that day and guess at passwords without waits. After a restore the sign-ins are those of that day, so only an admin gets
in until one has looked at the list of people.

An AI program that you connect works with the rights of the page "AI connection". What the program asks you before, and
what stays open, is in [docs/API.md](docs/API.md).
