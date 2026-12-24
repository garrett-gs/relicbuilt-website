# RELIC Tools — Capacitor iOS shell

Native iOS app wrapping `https://axiom.relicbuilt.com/tools` with native camera,
haptics, and push notifications. Distributed via TestFlight only.

## One-time setup

CocoaPods (iOS dependency manager — needed by Capacitor):

```sh
sudo gem install cocoapods -v 1.15.2
```

Then from this folder:

```sh
npm install
npx cap add ios
npx cap sync ios
```

`cap add ios` creates `ios/App/App.xcworkspace` — that's the Xcode project.

## Day-to-day

```sh
npx cap open ios        # opens Xcode
npx cap sync ios        # re-sync plugin changes after a plugin add/update
```

## First build + TestFlight submission

1. `npx cap open ios`
2. In Xcode: select the **App** target, **Signing & Capabilities** tab
3. Team → your Apple Developer team
4. Bundle Identifier: `com.relicbuilt.tools` (already set in `capacitor.config.ts`)
5. **Product → Archive** (takes a few minutes)
6. **Distribute App → App Store Connect → Upload**
7. In appstoreconnect.apple.com → TestFlight → Internal Testing group → Add build

Install the TestFlight app on your iPhone to receive the build.

## Updating the app

Because `capacitor.config.ts` has `server.url` pointing at production, **the
app always runs the latest shipped web code**. You only re-build the iOS
shell when:

- Capacitor plugins change (e.g. adding a new native plugin)
- App icon or splash screen change
- App metadata (name, bundle id) change

Normal web updates ship via Vercel exactly as today — no App Store submission
needed.
