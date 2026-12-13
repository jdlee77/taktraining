# Connect to TAK Servers as a client; the Embedded Server is optional

The platform plays Scenarios by connecting to an existing TAK Server as a client, rather than being a TAK Server itself. Customers and demo sites already run their own TAK Servers (official TAK Server, OpenTAKServer, FreeTAKServer), and showing capability *on their infrastructure* is more convincing and portable than bringing our own. An Embedded Server (a minimal TAK Server built into the platform) is kept as an option for when no TAK Server is available, for example on an offline demo kit.

## Considered Options

- **Bundle a full TAK Server**: heavy (Java, Postgres, tak.gov licensing) and doesn't help at sites with their own server.
- **Be the server only**: simplest to control, but can't demonstrate against a customer's real server.

## Consequences

Everything the platform does must work with ordinary client permissions on a TAK Server, so Scenarios cannot depend on server-side admin features. Keeping Runs apart on a shared server depends on that server's groups or channels.
