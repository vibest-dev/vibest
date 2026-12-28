package sock

const Protocol = "75"

const HeaderProtocol = "vibest-protocol"
const HeaderGeneration = "vibest-generation"
const HeaderSessionId = "vibest-session-id"
const HeaderProjectId = "vibest-project-id"
const HeaderHarness = "vibest-harness"
const HeaderApp = "vibest-app"
const HeaderDirectory = "vibest-directory"
const HeaderEnvironmentID = "vibest-environment-id"
const HeaderAuthorization = "authorization"
const HeaderUserAgent = "user-agent"
const HeaderVia = "via"
const HeaderPrefer = "prefer"

const MinimalAnswer = "return=minimal"

var CallerEnvKeys = []string{"HC_TERMINAL_ID", "HC_TERMINAL_SOCKET", "HERDR_PANE_ID", "HERDR_SOCKET_PATH", "REX_BLOCK"}

var SessionEnvKeys = []string{"VIBEST_SESSION_ID", "VIBEST_PROCESS_ID", "VIBEST_BOT"}

const ProjectPrefix = "^prj_[0-9A-Za-z]{8,26}$"
const EnvironmentIDPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
const SessionIDPattern = "^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$"
