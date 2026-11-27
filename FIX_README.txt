VibeSpace Django fixes

Back up your current project. Stop the server. Extract these files directly into the folder containing manage.py and replace matching files. Do not delete your database, venv, or data folder.
Run python manage.py check, python manage.py migrate, then python manage.py runserver 0.0.0.0:5566 for a trusted LAN demo. Open using the host LAN IP from both devices, or use your existing deployment URL.
New room codes grant edit membership; keep them private. Existing 6-character codes remain accepted, new codes are 12 characters. View tokens retain view-only permissions for that account. Existing saved code is not overwritten; choose a Python starter manually if needed.
Backend integration and JS syntax checks passed; browser navigation was blocked by the testing environment, so UI and live deployment are not end-to-end verified. Original code runner executes server-side code; do not expose it to untrusted users/public internet without sandboxing. Real-time state is in memory and needs a single server process for this implementation.
