package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const herdrAppRecord = "vibest-installed.json"

func herdrAppCommand() *Command {
	return &Command{
		Name:      "herdr-app",
		About:     "vibest's interface for herdr-app",
		LongAbout: "vibest's mods, layout, themes and key bindings for herdr-app, released with each vibest version so they match its vibestd",
		Subcommands: []*Command{
			{
				Name:      "install",
				About:     "Install vibest's herdr-app mods for this vibest version",
				LongAbout: "Downloads vibest-herdr-app-<version>.tar.gz from this vibest's release and installs it into the herdr-app home ($HERDR_APP_HOME, else $XDG_CONFIG_HOME/herdr-app, else ~/.config/herdr-app). A vibest mod, layout or theme you edited is kept as <name>-edited beside the new copy; your own key bindings stay; settings.json and anything not vibest's are never touched. Once installed, vibest upgrade keeps them matched to vibestd",
				Run:       herdrAppInstall,
				Prints:    "plain text: what was installed and what was kept",
			},
		},
	}
}

func herdrAppInstall(*Matches) int {
	home := herdrAppHome()
	if info, err := os.Stat(home); err != nil || !info.IsDir() {
		return exitText("HerdrAppNotFound: there is no herdr-app home at " + home + ". Install herdr-app and open it once, or set HERDR_APP_HOME to its home, then run vibest herdr-app install again")
	}
	if err := installHerdrApp(home); err != nil {
		return exitText("HerdrAppInstallFailed: " + err.Error())
	}
	return 0
}

func updateHerdrApp() {
	home := herdrAppHome()
	if !herdrAppInstalled(home) {
		return
	}
	if err := installHerdrApp(home); err != nil {
		WriteStdoutLine("vibest's herdr-app mods were not updated (" + err.Error() + "); run vibest herdr-app install")
	}
}

func herdrAppHome() string {
	if home := os.Getenv("HERDR_APP_HOME"); home != "" {
		return home
	}
	if config := os.Getenv("XDG_CONFIG_HOME"); config != "" {
		return filepath.Join(config, "herdr-app")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "herdr-app")
}

func herdrAppInstalled(home string) bool {
	if _, err := os.Stat(filepath.Join(home, herdrAppRecord)); err == nil {
		return true
	}
	mods, _ := filepath.Glob(filepath.Join(home, "mods", "vibest-*"))
	return len(mods) > 0
}

func installHerdrApp(home string) error {
	dir, err := os.MkdirTemp("", "vibest-herdr-app-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	name := "vibest-herdr-app-" + Version + ".tar.gz"
	base := herdrAppReleaseBase()
	archive := filepath.Join(dir, name)
	client := update.BuildHTTPClient(update.DefaultHTTPTimeout)
	if _, err := update.DownloadAndVerify(client, base+"/"+name, base+"/SHA256SUMS", name, archive, func(update.DownloadProgress) {}); err != nil {
		return errors.New(name + " could not be fetched (" + err.Error() + "); nothing in " + home + " was changed")
	}
	shipped := filepath.Join(dir, "tree")
	if _, err := update.ExtractTarGz(archive, shipped); err != nil {
		return errors.New(name + " could not be unpacked (" + err.Error() + "); nothing in " + home + " was changed")
	}
	if err := syncHerdrApp(shipped, home, WriteStdoutLine); err != nil {
		return errors.New("installing into " + home + " failed: " + sock.OSErrorText(err))
	}
	WriteStdoutLine("vibest's herdr-app mods " + Version + " are installed in " + home)
	return nil
}

func herdrAppReleaseBase() string {
	method := update.InstallMethod{}
	if self, err := selfCommand(); err == nil {
		method = update.DetectInstallMethod(self, self[0])
	}
	return strings.TrimRight(update.ReleaseConfigFor(method).ReleasesURL, "/") + "/download/v" + Version
}

func syncHerdrApp(shipped, home string, say func(string)) error {
	installed := map[string]map[string]string{}
	if data, err := os.ReadFile(filepath.Join(home, herdrAppRecord)); err == nil {
		_ = json.Unmarshal(data, &installed)
	}
	units, err := herdrAppUnits(shipped)
	if err != nil {
		return err
	}
	for unit, was := range installed {
		if slices.Contains(units, unit) {
			continue
		}
		if target := filepath.Join(home, unit); untouched(target, was) {
			if err := os.RemoveAll(target); err != nil {
				return err
			}
		}
		delete(installed, unit)
	}
	for _, unit := range units {
		want, err := fingerprints(filepath.Join(shipped, unit))
		if err != nil {
			return err
		}
		target := filepath.Join(home, unit)
		was, recorded := installed[unit]
		if recorded && maps.Equal(was, want) && untouched(target, want) {
			continue
		}
		if !recorded {
			was = want
		}
		if _, err := os.Lstat(target); err == nil && !untouched(target, was) {
			clone := editedName(target)
			if err := os.Rename(target, clone); err != nil {
				return err
			}
			say("you edited " + target + "; it is kept as " + clone + ", and vibest's new copy is in its place")
		}
		if err := placeUnit(filepath.Join(shipped, unit), target); err != nil {
			return err
		}
		installed[unit] = want
	}
	if err := mergeHerdrAppKeys(shipped, home, say); err != nil {
		return err
	}
	record, err := json.MarshalIndent(installed, "", "  ")
	if err != nil {
		return err
	}
	return writeByRename(filepath.Join(home, herdrAppRecord), append(record, '\n'))
}

func herdrAppUnits(shipped string) ([]string, error) {
	var units []string
	tops, err := os.ReadDir(shipped)
	if err != nil {
		return nil, err
	}
	for _, top := range tops {
		if !top.IsDir() {
			continue
		}
		entries, err := os.ReadDir(filepath.Join(shipped, top.Name()))
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			units = append(units, top.Name()+"/"+entry.Name())
		}
	}
	return units, nil
}

func fingerprints(unit string) (map[string]string, error) {
	files := map[string]string{}
	err := filepath.WalkDir(unit, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != unit && strings.HasPrefix(entry.Name(), ".") {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		name, _ := filepath.Rel(filepath.Dir(unit), path)
		if path != unit {
			name, _ = filepath.Rel(unit, path)
		}
		sum, err := update.SHA256File(path)
		files[filepath.ToSlash(name)] = sum
		return err
	})
	return files, err
}

func untouched(target string, files map[string]string) bool {
	found, err := fingerprints(target)
	if err != nil {
		return false
	}
	for _, helper := range []string{"gpui-kit.d.ts", "herdr.d.ts", "jsconfig.json"} {
		if _, ok := files[helper]; !ok {
			delete(found, helper)
		}
	}
	return maps.Equal(found, files)
}

func editedName(target string) string {
	ext := ""
	if info, err := os.Stat(target); err == nil && !info.IsDir() {
		ext = filepath.Ext(target)
	}
	base := strings.TrimSuffix(target, ext) + "-edited"
	for i := 1; ; i++ {
		name := base
		if i > 1 {
			name += "-" + strconv.Itoa(i)
		}
		if _, err := os.Lstat(name + ext); errors.Is(err, fs.ErrNotExist) {
			return name + ext
		}
	}
}

func placeUnit(src, target string) error {
	parent := filepath.Dir(target)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".vibest-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	staged := filepath.Join(stage, "new")
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if info.IsDir() {
		if err := os.CopyFS(staged, os.DirFS(src)); err != nil {
			return err
		}
		if err := os.Rename(target, filepath.Join(stage, "old")); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	} else {
		data, err := os.ReadFile(src)
		if err != nil {
			return err
		}
		if err := os.WriteFile(staged, data, 0o644); err != nil {
			return err
		}
	}
	return os.Rename(staged, target)
}

func writeByRename(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Chmod(file.Name(), 0o644)
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func mergeHerdrAppKeys(shipped, home string, say func(string)) error {
	give, err := os.ReadFile(filepath.Join(shipped, "keys.json"))
	if err != nil {
		return err
	}
	userFile := filepath.Join(home, "keys.json")
	mine, err := os.ReadFile(userFile)
	if errors.Is(err, fs.ErrNotExist) {
		say("no " + userFile + " yet: open herdr-app once, then run vibest herdr-app install again to add vibest's keys")
		return nil
	}
	if err != nil {
		return err
	}
	mods, err := os.ReadDir(filepath.Join(shipped, "mods"))
	if err != nil {
		return err
	}
	names := make([]string, len(mods))
	for i, mod := range mods {
		names[i] = mod.Name()
	}
	merged, kept, err := mergeKeys(mine, give, names)
	if err != nil {
		say("vibest's keys were not added: " + userFile + " is not plain JSON (" + err.Error() + ")")
		return nil
	}
	var before bytes.Buffer
	if json.Compact(&before, mine) != nil || !bytes.Equal(before.Bytes(), merged) {
		var out bytes.Buffer
		if err := json.Indent(&out, merged, "", "  "); err != nil {
			return err
		}
		out.WriteByte('\n')
		if err := writeByRename(userFile, out.Bytes()); err != nil {
			return err
		}
	}
	for _, key := range kept {
		say("kept your own binding for " + key + "; vibest's is in its keys.json")
	}
	return nil
}

type keyEntry struct {
	key   string
	value json.RawMessage
}

func mergeKeys(mine, shipped []byte, mods []string) ([]byte, []string, error) {
	have, err := orderedObject(mine)
	if err != nil {
		return nil, nil, err
	}
	give, err := orderedObject(shipped)
	if err != nil {
		return nil, nil, err
	}
	var sections []keyEntry
	var kept []string
	for _, section := range union(have, give) {
		haveKeys, err := orderedObject(lookup(have, section))
		if err != nil {
			return nil, nil, err
		}
		giveKeys, err := orderedObject(lookup(give, section))
		if err != nil {
			return nil, nil, err
		}
		var into []keyEntry
		for _, key := range union(haveKeys, giveKeys) {
			mineAction, shippedAction := lookup(haveKeys, key), lookup(giveKeys, key)
			if mineAction != nil && !missingVibestMod(mineAction, mods) {
				into = append(into, keyEntry{key, mineAction})
				if shippedAction != nil && !bytes.Equal(compact(mineAction), compact(shippedAction)) {
					kept = append(kept, section+" "+key)
				}
			} else if shippedAction != nil {
				into = append(into, keyEntry{key, shippedAction})
			}
		}
		if len(into) > 0 {
			sections = append(sections, keyEntry{section, encodeObject(into)})
		}
	}
	return encodeObject(sections), kept, nil
}

func orderedObject(data []byte) ([]keyEntry, error) {
	if data == nil {
		return nil, nil
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return nil, errors.New("not a JSON object")
	}
	var entries []keyEntry
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return nil, err
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return nil, err
		}
		entries = append(entries, keyEntry{token.(string), value})
	}
	_, err := decoder.Token()
	return entries, err
}

func lookup(entries []keyEntry, key string) json.RawMessage {
	for _, entry := range entries {
		if entry.key == key {
			return entry.value
		}
	}
	return nil
}

func union(first, second []keyEntry) []string {
	var keys []string
	for _, entry := range first {
		keys = append(keys, entry.key)
	}
	for _, entry := range second {
		if lookup(first, entry.key) == nil {
			keys = append(keys, entry.key)
		}
	}
	return keys
}

func encodeObject(entries []keyEntry) []byte {
	out := []byte{'{'}
	for i, entry := range entries {
		if i > 0 {
			out = append(out, ',')
		}
		key, _ := json.Marshal(entry.key)
		out = append(append(append(out, key...), ':'), compact(entry.value)...)
	}
	return append(out, '}')
}

func compact(value json.RawMessage) []byte {
	var out bytes.Buffer
	if json.Compact(&out, value) != nil {
		return value
	}
	return out.Bytes()
}

func missingVibestMod(action json.RawMessage, mods []string) bool {
	var id string
	if json.Unmarshal(action, &id) != nil {
		var command struct{ Command string }
		_ = json.Unmarshal(action, &command)
		id = command.Command
	}
	name, _, _ := strings.Cut(id, ":")
	dot := strings.Index(name, ".")
	return strings.HasPrefix(name, "vibest-") && dot > len("vibest-") && name[dot+1:] != "" && !slices.Contains(mods, name[:dot])
}
