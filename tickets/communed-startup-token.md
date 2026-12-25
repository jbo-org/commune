# Daemon startup token integration

Load or exclusively create the user token at <commune-root>/user.token before privileged endpoints are available. Require it for user administration through the web UI or API. Keep it out of service logs and test restart reuse, concurrent startup and initialization failures using the normal daemon entry point.
