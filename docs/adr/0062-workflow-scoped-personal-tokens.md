# Workflow roles on personal access tokens

New personal access tokens carry explicit workflow IDs and roles alongside their API scopes. The server validates the selections on issue and intersects them with current authority on every request. Administrator credentials delegate only the selected workflow roles. Existing tokens retain their previous access until expiry or revocation, because their owners never chose workflow roles for them.

One local MCP connection uses one personal token. Its work profile can expose tools from several roles, with the server checking access to each target. The dashboard renders an empty credential field for the person to fill in their private host configuration. Installation previews remain free of credentials.
