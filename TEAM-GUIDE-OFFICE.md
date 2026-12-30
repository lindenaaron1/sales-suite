# Sales Suite for a team, in one office

One computer in the office holds the data: the **main computer**. The others open Sales Suite over your own network. It costs nothing. If people also work from elsewhere, take the [AWS guide](TEAM-GUIDE-AWS.md).

**You need** a Windows PC or Mac that is on whenever somebody works, the others on the same network, and a phone with a free authenticator app for everybody. A guest Wi-Fi usually keeps computers apart.

**On the main computer**

1. [Install Sales Suite](README.md#install), or use the one you have. Everything in it stays.
2. Open **Settings**, **Team**, **Turn On Team Mode**. Name the team, and choose your sign-in name and password. Set up the authenticator app on your phone, and keep the recovery codes on paper. Only then is team mode on, and you are the first admin.
3. Windows may ask whether networks may access **Node.js JavaScript Runtime**. That is the part of Sales Suite the others talk to: press **Allow** (older Windows: tick **Private networks** only, then **Allow access**). You must be an administrator of this computer. For anybody else each answer keeps the others out. Then an administrator opens **Windows Security**, **Firewall & network protection**, **Allow an app through firewall**, **Change settings**, and ticks that name and **Private**. A Mac may ask about **node**: **Allow**. Sales Suite itself lets in only your own private network. If it says that Windows takes that for a public one: Windows **Settings**, **Network & internet**, your connection, **Private network**.
4. Open **Settings**, **Office**. Switch on **Keep it awake while it is plugged in**. Under **Daily backup** choose a folder, best on another disk or a USB stick, and press **Save**. While this computer is off or asleep, the others wait. When you close its window, Sales Suite works on as a small icon beside the clock (Mac: in the menu bar). Click the icon to open the window again or to quit.
5. Under **People**, **Add a Person**: name, role, manager, apps. **Copy** the invitation and send it to that person alone. It works once, for a short time.

An **Admin** may do everything. A **Manager** works with their own and their team's records and reports. A **Rep** works with their own records. You change this under **Roles** and **Sharing**.

**On every other computer**

6. [Install Sales Suite](README.md#install) and open it. Copy the whole text your admin sent. Choose **File**, **Join a team…**, and press **Join**.
7. Sales Suite names the main computer that the text leads to. If that is the computer of your team, press **Join** again. If you don't know the name, press **Cancel** and ask your admin.
8. Choose a password, set up the authenticator app, and keep the recovery codes. What you entered on this computer before stays on it, and comes back with **File**, **Leave the team…**.

A Mac asks whether Sales Suite may find devices on your local network: **Allow**. Later it is under **System Settings**, **Privacy & Security**, **Local Network**.

**Good to know**

- **Never open a port in your router**, and don't use a tunnel. Everything between the computers is encrypted.
- **The office network:** the main computer remembers the network in which you turned team mode on, by its router. In any other network it lets nobody in: at home, in a hotel, and also after you get a new router. If that network is yours too, an admin says so at the main computer: **Settings**, **Office**, **This Is Our Office Network**, once for each network. Best leave the main computer where it is.
- **How the others find it:** by its last addresses, then by its name, then by asking the up to 254 nearest addresses of their own network. So keep all computers behind the same router. Computers behind a second router count as one, and share 50 connections: enough for a few of them. A Windows computer doesn't search a network that Windows calls public, unless it reached the main computer there before. If a computer no longer finds the main computer, the admin sends that person the text from **Settings**, **Office**, **Show the Text**, and they choose **File**, **New text from the admin…**.
- **Somebody leaves:** **People**, the menu beside the person, **Deactivate**. They are signed out at once, and you choose who gets their records.
- **A lost password or phone:** an admin chooses **Reset Password** or **Reset Second Step** in that menu and sends the new text. The person copies it, chooses **File**, **New text from the admin…**, and presses **Use it**. The only admin can't sign in: on the main computer, **Help**, **An admin can't sign in…**.
- **A new main computer:** make a backup with **File**, **Back up…**, and shut Sales Suite on the old one for good. Install it on the new one, and choose the backup under **File**, **Restore…**. Sign in there, and press **Settings**, **Office**, **This Is the Main Computer Now**: until then it lets nobody in. It asks the same when its data was copied to another computer, or put back on a former main computer. Never run two main computers: each would keep a part of your work. Then everybody joins again, as in the next point. If it only asks whether it is still the main computer (it lost its own notes, as after a power cut, or could not make sure that it is the same computer), **This Is Still the Main Computer** changes nothing for the others. Both questions name the network the computer is in, and your yes makes it an office network: answer them in your office.
- **After File, Restore…** everybody has the password, authenticator app and role of the backup's day; invitations and AI keys are gone. An admin signs in at the main computer and looks at the list of people shown there: until then nobody else gets in.
- **A lost backup or a stolen computer:** at the main computer, **Settings**, **Office**, **Make a New Connection**. Whoever has the backup or the computer finds no way in with it any more, and everybody but you is signed out. Then press **Show the Text**, **Copy**, and send the new text to everybody. On each computer they choose **File**, **Leave the team…**, then **File**, **Join a team…**, and sign in as before. Whoever was invited and has not joined yet needs **New Invitation**, in the menu beside their name under **People**. After a lost backup also reset everybody's password and second step there, and change your own under **My sign-in**. Do it again after you put back a backup that is older than the last new connection.
- **The text for joining** is taken out of the clipboard after joining. If Windows keeps a clipboard history (Windows key and V), clear it there too.
- An admin sets the time zone and the currency for the whole team under **Settings**, **General**, and under **Office**, **Sign out after**, how long somebody may do nothing before they must sign in again.
- **Stop:** **Settings**, **Office**, **Turn Off Team Mode**. It asks for your password and a code. The others can't reach it any more, and all records stay.

A backup holds all your customers' data: keep it safe.

**Not there yet:** the computers need addresses of the usual kind (IPv4, such as 192.168.1.20); a network with only the newer kind (IPv6) doesn't work. Not yet tested in a real office, and not on a Mac: there the question about the local network may come again after an update.
