package update

import "testing"

func TestDetectsCurlNpmAndDevCheckoutInstallMethods(t *testing.T) {
	cases := []struct {
		argv []string
		real string
		want InstallMethod
	}{
		{[]string{"/Users/me/.local/bin/vibest"}, "/Users/me/.local/share/vibest/versions/0.1.0/bin/vibest", InstallMethod{Kind: InstallCurl, ShareDir: "/Users/me/.local/share/vibest"}},
		{[]string{"/opt/homebrew/bin/vibest"}, "/opt/homebrew/lib/node_modules/@vibest/cli-darwin-arm64/bin/vibest", InstallMethod{Kind: InstallNpm, Manager: PackageManager{Kind: ManagerNpm, Prefix: "/opt/homebrew"}, Binary: "/opt/homebrew/lib/node_modules/@vibest/cli-darwin-arm64/bin/vibest"}},
		{[]string{"/Users/me/.bun/bin/vibest"}, "/Users/me/.bun/install/global/node_modules/@vibest/cli/bin/vibest", InstallMethod{Kind: InstallNpm, Manager: PackageManager{Kind: ManagerBun, Home: "/Users/me/.bun"}, Binary: "/Users/me/.bun/install/global/node_modules/@vibest/cli/bin/vibest"}},
		{[]string{"/Users/me/Library/pnpm/vibest"}, "/Users/me/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest", InstallMethod{Kind: InstallNpm, Manager: PackageManager{Kind: ManagerPnpm}, Binary: "/Users/me/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest"}},
		{[]string{"/Users/me/Library/pnpm/bin/vibest"}, "/Users/me/Library/pnpm/store/v11/links/@vibest/cli-darwin-arm64/0.1.0/6a5f/node_modules/@vibest/cli-darwin-arm64/bin/vibest", InstallMethod{Kind: InstallNpm, Manager: PackageManager{Kind: ManagerPnpm}, Binary: "/Users/me/Library/pnpm/store/v11/links/@vibest/cli-darwin-arm64/0.1.0/6a5f/node_modules/@vibest/cli-darwin-arm64/bin/vibest"}},
		{[]string{"bun", "packages/cli/src/main.ts"}, "", InstallMethod{Kind: InstallDevCheckout}},
		{[]string{"/tmp/repo/packages/cli/dist/vibest"}, "", InstallMethod{Kind: InstallDevCheckout}},
	}
	for _, c := range cases {
		if got := DetectInstallMethod(c.argv, c.real); got != c.want {
			t.Errorf("DetectInstallMethod(%v, %q) = %+v, want %+v", c.argv, c.real, got, c.want)
		}
	}
}

func TestBuildsPackageManagerInstallAndRemoveCommands(t *testing.T) {
	target := FindTarget("darwin-arm64")
	bunReal := "/u/.bun/install/global/node_modules/@vibest/cli/bin/vibest"
	pnpmReal := "/u/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest"
	npmReal := "/opt/my node/lib/node_modules/@vibest/cli/bin/vibest"
	checks := []struct{ got, want string }{
		{InstallCommand(bunReal, "0.2.0", target).Shown(), "BUN_INSTALL=/u/.bun bun add -g @vibest/cli@0.2.0 @vibest/cli-darwin-arm64@0.2.0"},
		{InstallCommand(pnpmReal, "0.2.0", target).Shown(), "PNPM_HOME=/u/Library/pnpm pnpm add -g @vibest/cli@0.2.0"},
		{DistTagsCommand(bunReal, "beta").Shown(), "BUN_INSTALL=/u/.bun bun pm view @vibest/cli@beta version --json"},
		{DistTagsCommand(pnpmReal, "latest").Shown(), "PNPM_HOME=/u/Library/pnpm pnpm view @vibest/cli@latest version --json"},
		{DistTagsCommand(npmReal, "beta").Shown(), "npm view @vibest/cli@beta version --json --prefix '/opt/my node'"},
		{RemoveCommand(PathVibest{Link: "/u/.bun/bin/vibest", Real: bunReal, LinkDir: "/u/.bun/bin"}), "bun remove -g @vibest/cli"},
		{RemoveCommand(PathVibest{Link: "/u/.local/bin/vibest", Real: bunReal, LinkDir: "/u/.local/bin"}), "bun remove -g @vibest/cli && rm /u/.local/bin/vibest"},
		{RemoveCommand(PathVibest{Link: "/u/Library/pnpm/vibest", Real: pnpmReal, LinkDir: "/u/Library/pnpm"}), "pnpm remove -g @vibest/cli"},
		{InstallCommand(npmReal, "0.2.0", target).Shown(), "npm install -g --prefix '/opt/my node' @vibest/cli@0.2.0"},
		{RemoveCommand(PathVibest{Link: "/opt/my node/bin/vibest", Real: npmReal, LinkDir: "/opt/my node/bin"}), "npm uninstall -g --prefix '/opt/my node' @vibest/cli"},
		{RemoveCommand(PathVibest{Link: "/opt/my node/bin/vibest", Real: npmReal, LinkDir: "/opt/my node/bin", LinkNeedsRoot: true, PackagesNeedsRoot: true}), `sudo env PATH='/opt/my node/bin':"$PATH" npm uninstall -g --prefix '/opt/my node' @vibest/cli`},
		{RemoveCommand(PathVibest{Link: "/Users/me/.local/bin/vibest", Real: "/Users/me/.local/share/vibest/versions/0.1.0/bin/vibest", LinkDir: "/Users/me/.local/bin"}), "rm /Users/me/.local/bin/vibest"},
		{ShellQuote("it's"), "'it'\\''s'"},
		{ShellQuote(""), "''"},
	}
	for _, c := range checks {
		if c.got != c.want {
			t.Errorf("got %q, want %q", c.got, c.want)
		}
	}
}
