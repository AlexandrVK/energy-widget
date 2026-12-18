# Energy — Power Outage Schedule Widget for Mykolaiv

[Русская версия](README.md)

An Android home-screen widget (Kotlin) with an iOS Scriptable companion (JavaScript) displaying scheduled and emergency power outage timetables by street address.

**Built specifically for the city of Mykolaiv, Ukraine.** Addresses, outage queues, and emergency alerts are fetched from official public pages of JSC "Mykolaivoblenergo" (`off.energy.mk.ua` and `energy.mk.ua/vidklyuchennya/`). This is an independent community project and is not affiliated with Mykolaivoblenergo.

## Key Features

- **12h / 24h Radial Clock Dial:** Color-coded 30-minute sectors (green — power on, yellow — possible outage, red — scheduled outage). Tapping any sector displays exact time intervals and durations.
- **Emergency Outage Overlay:** Address-specific emergency outages render as diagonal red-yellow stripes overlaid on the planned schedule; tapping shows outage time, duration, and reason. Includes emergency queue badges (GAV / SGAV).
- **Next-Day Forecast:** Automatically shows a "Tomorrow" toggle once the next day's schedule is published, with a 10-second preview mode on the home-screen widget.
- **Audio Alerts:** Optional sound notifications when tomorrow's forecast appears or when today's/tomorrow's schedule changes, with custom ringtone selection and a test button.
- **Address Profiles & Themes:** Multiple saved locations (e.g., Home, Work) with independent settings, System/Light/Dark themes, and configurable refresh intervals (15 / 30 / 60 min).
- **Silent Smart Refresh & In-App Updates:** Resizable widget with manual refresh button, silent update on screen unlock, and daily in-app release checking.

## Build & CI/CD

Every push to `main` triggers a **GitHub Actions** workflow that builds a signed release APK (`energy-widget.apk`), published under the `latest` release and workflow artifacts.
