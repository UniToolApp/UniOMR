# UniOMR activation codes (owner only)

This tool makes the activation codes UniOMR asks for. It works fully offline.
**Keep the tool's private key to yourself.** Anyone holding it can make codes.

## One-time setup

From the repository root (Rust installed: <https://rustup.rs>):

```bash
cd tools/license-keygen
cargo build --release
./target/release/uniomr-keygen init
```

`init` does two things:

- It saves your **private key** to `uniomr-private.key`. Back it up somewhere
  safe, such as a USB stick. Never commit it or send it to anyone. If you lose
  it you can't make new codes, and if you replace it every code already issued
  stops working.
- It writes the matching **public key** into
  `app/src-tauri/license_public_key.txt`. Commit that file and build a release:
  from that version on, UniOMR asks for activation.

As long as `license_public_key.txt` is empty, the app runs without asking for
any code.

## Making a code

The customer opens UniOMR and sends you the **device ID** the activation
screen shows, for example `KDNM-7NZE-K8PA-C8Q4`. Then run:

```bash
./target/release/uniomr-keygen issue KDNM-7NZE-K8PA-C8Q4              # lifetime
./target/release/uniomr-keygen issue KDNM-7NZE-K8PA-C8Q4 --days 365   # one year from today
./target/release/uniomr-keygen issue KDNM-7NZE-K8PA-C8Q4 --until 2027-06-30
```

Send them the code it prints. They paste it in and press Activate. The code
only works on that computer.

To see what a code contains (computer, issue date, end date, and whether you
signed it):

```bash
./target/release/uniomr-keygen check <CODE>
```

## How it's protected

- **Signed codes (Ed25519):** the app holds only the public key, so nobody
  else can make a working code.
- **Tied to one computer:** a code is linked to the Windows machine ID. If
  Windows is reinstalled the ID changes and the computer needs a new code.
- **Time:** an end date can't be stretched by turning the clock back. The app
  keeps a signed record of the latest time it saw, in two separate folders, and
  it also checks the modification times of its own data files. If the clock
  is behind those, the app locks until the correct date is set.
- **The check lives in the Rust shell:** without activation the engine never
  starts, so editing the interface doesn't get around it.

No offline protection is unbreakable. Someone who decompiles the program and
modifies its files can still get past it. This system stops ordinary users and
any attempt to copy the program or change the date.

---

## بالعربي باختصار

١. مرة وحدة: `cargo build --release` بعدين `uniomr-keygen init`. احفظ ملف
`uniomr-private.key` بمكان آمن ولا ترسله لأي أحد. ارفع ملف
`license_public_key.txt` اللي تغيّر وسوّي إصدار جديد.

٢. لكل زبون: ياخذ «معرّف الجهاز» من شاشة التفعيل ويرسله إلك، وإنت تشغّل:
`uniomr-keygen issue <المعرّف>`. هذا ينطي رمز مدى الحياة. للرمز المحدد بمدة
تضيف `--days 365`، أو تحدد تاريخ النهاية بـ `--until 2027-06-30`.

٣. ترسل الرمز للزبون، وهو يلصقه ويضغط «تفعيل».
