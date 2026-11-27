const READ_ONLY_COMMANDS = new Set([
	"cat",
	"head",
	"tail",
	"wc",
	"sort",
	"uniq",
	"diff",
	"cmp",
	"comm",
	"file",
	"stat",
	"du",
	"df",
	"tree",
	"ls",
	"pwd",
	"whoami",
	"id",
	"hostname",
	"uname",
	"date",
	"uptime",
	"ps",
	"printenv",
	"which",
	"whereis",
	"type",
	"echo",
	"printf",
	"jq",
	"bat",
	"eza",
	"exa",
	"rg",
	"grep",
	"egrep",
	"fgrep",
	"find",
	"fd",
	"md5sum",
	"sha1sum",
	"sha256sum",
	"shasum",
	"cksum",
	"basename",
	"dirname",
	"realpath",
	"readlink",
	"git",
]);

const GIT_READ_ONLY_SUBCOMMANDS = new Set([
	"status",
	"log",
	"diff",
	"show",
	"blame",
	"ls-files",
	"ls-tree",
	"ls-remote",
	"rev-parse",
	"rev-list",
	"describe",
	"shortlog",
	"whatchanged",
	"cat-file",
	"grep",
	"show-ref",
	"for-each-ref",
	"count-objects",
	"check-ignore",
	"check-attr",
	"merge-base",
	"name-rev",
	"diff-tree",
	"diff-files",
	"diff-index",
]);

const COMMAND_FLAG_DENYLIST: Record<string, RegExp> = {
	find: /(^|\s)-(exec|execdir|delete|ok|okdir|fprint|fprint0|fprintf|fls)(\s|$)/,
	fd: /(^|\s)(-x|-X|--exec|--exec-batch)(\s|=|$)/,
	rg: /(^|\s)(--pre|--pre-glob|--hostname-bin)(\s|=|$)/,
	sort: /(^|\s)(-o|--output|--compress-program)(\s|=|$)/,
	tree: /(^|\s)(-o|--output)(\s|=|$)/,
	date: /(^|\s)(-s|--set)(\s|=|$)/,
	file: /(^|\s)-C(\s|$)/,
	bat: /(^|\s)(--pager|-P)(\s|=|$)/,
};

const GIT_DANGEROUS_ARG = /^(--ext-diff|--textconv|--output|--open-files-in-pager|-o$|-O)/;

const GIT_BRANCH_FLAGS = new Set([
	"-a",
	"-r",
	"-v",
	"-vv",
	"-l",
	"--list",
	"--show-current",
	"--contains",
	"--no-contains",
	"--merged",
	"--no-merged",
	"--column",
	"--sort",
	"--format",
]);

const GIT_TAG_FLAGS = new Set(["-l", "-n", "--list", "--sort", "--contains", "--merged", "--no-merged"]);

const GIT_CONFIG_FLAGS = new Set(["--get", "--get-all", "--get-regexp", "--list", "-l"]);

function splitShellSegments(command: string): string[] {
	return command
		.split(/&&|\|\||[;|&\n]/)
		.map((segment) => segment.trim())
		.filter(Boolean);
}

function stripCommandPrefixes(tokens: string[]): string[] {
	const firstCommand = tokens.findIndex((token) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
	return firstCommand === -1 ? [] : tokens.slice(firstCommand);
}

function commandBasename(token: string): string {
	const slash = token.lastIndexOf("/");
	return slash === -1 ? token : token.slice(slash + 1);
}

function gitSubcommandIndex(args: string[]): number {
	for (let index = 0; index < args.length; index++) {
		const arg = args[index] ?? "";
		if (arg === "-c" || arg === "-C" || arg === "--git-dir" || arg === "--work-tree") {
			index += 1;
			continue;
		}
		if (!arg.startsWith("-")) return index;
	}
	return -1;
}

function isReadOnlyGit(args: string[]): boolean {
	const index = gitSubcommandIndex(args);
	if (index === -1) return false;

	const subcommand = args[index];
	if (!subcommand) return false;
	const rest = args.slice(index + 1);

	if (GIT_READ_ONLY_SUBCOMMANDS.has(subcommand)) {
		return !rest.some((arg) => GIT_DANGEROUS_ARG.test(arg));
	}

	if (subcommand === "branch") {
		return rest.every((arg) => arg.startsWith("-") && GIT_BRANCH_FLAGS.has(arg));
	}
	if (subcommand === "tag") {
		return rest.every((arg) => arg.startsWith("-") && GIT_TAG_FLAGS.has(arg));
	}
	if (subcommand === "remote") {
		return rest.length === 0 || rest[0] === "-v" || rest[0] === "--verbose" || rest[0] === "show";
	}
	if (subcommand === "config") {
		return rest.length > 0 && GIT_CONFIG_FLAGS.has(rest[0] ?? "");
	}

	return false;
}

function isReadOnlySegment(segment: string): boolean {
	const tokens = stripCommandPrefixes(segment.split(/\s+/).filter(Boolean));
	if (tokens.length === 0) return false;

	const command = commandBasename(tokens[0] ?? "");
	const args = tokens.slice(1);

	if (!READ_ONLY_COMMANDS.has(command)) return false;
	if (command === "hostname") return args.length === 0;
	if (command === "git") return isReadOnlyGit(args);

	const denylist = COMMAND_FLAG_DENYLIST[command];
	return !denylist || !denylist.test(args.join(" "));
}

export function isReadOnlyCommand(command: string): boolean {
	if (!command.trim()) return false;
	// File-descriptor duplication (2>&1, >&2, >&-) touches no file; drop it so the
	// shell splitting below does not treat the `&` as a background separator.
	const normalized = command.replace(/\d*>&(?:\d+|-)/g, "");
	// Command substitution and process substitution can run arbitrary code.
	if (/\$\(|`|<\(/.test(normalized)) return false;
	// Any remaining output redirection can create or overwrite a file (-> is fine).
	if (/(^|[\s\d&])>{1,2}/.test(normalized)) return false;

	const segments = splitShellSegments(normalized);
	return segments.length > 0 && segments.every(isReadOnlySegment);
}
