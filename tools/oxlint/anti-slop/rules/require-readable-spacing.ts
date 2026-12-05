// Derived from ESLint Stylistic padding-line-between-statements (MIT); see vendor/eslint-stylistic/LICENSE and UPSTREAM.md.
import type { CreateRule, ESTree, SourceCode, Token as SyntaxToken, Comment, Location } from "@oxlint/plugins";

type Token = SyntaxToken | Comment;
type Matcher = (node: ESTree.Node, sourceCode: SourceCode) => boolean;
type Policy = { readonly always: boolean; readonly prev: Matcher; readonly next: Matcher };

const isSingleLine = (node: ESTree.Node): boolean => node.loc.start.line === node.loc.end.line;

const isTokenOnSameLine = (left: { loc: Location }, right: { loc: Location }): boolean =>
  left.loc.end.line === right.loc.start.line;

const isPunctuator = (token: Token, value: string): boolean => token.type === "Punctuator" && token.value === value;

const skipChainExpression = (node: ESTree.Node): ESTree.Node =>
  node.type === "ChainExpression" ? node.expression : node;

const isFunction = (node: ESTree.Node): boolean =>
  node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";

function isIIFEStatement(node: ESTree.Node): boolean {
  if (node.type !== "ExpressionStatement") return false;
  let expression = skipChainExpression(node.expression);
  if (expression.type === "UnaryExpression") expression = skipChainExpression(expression.argument);
  if (expression.type !== "CallExpression") return false;
  let callee: ESTree.Node = expression.callee;
  while (callee.type === "SequenceExpression") {
    const last = callee.expressions.at(-1);
    if (last === undefined) throw new Error("Padding rule invariant: sequence expression is empty");
    callee = last;
  }
  return isFunction(callee);
}

function isBlockLikeStatement(node: ESTree.Node, sourceCode: SourceCode): boolean {
  if (node.type === "DoWhileStatement" && node.body.type === "BlockStatement") return true;
  if (isIIFEStatement(node)) return true;
  const lastToken = sourceCode.getLastToken(node, (token: Token) => !isPunctuator(token, ";"));
  const belongingNode =
    lastToken && isPunctuator(lastToken, "}") ? sourceCode.getNodeByRangeIndex(lastToken.range[0]) : null;
  return !!belongingNode && (belongingNode.type === "BlockStatement" || belongingNode.type === "SwitchStatement");
}

const keyword =
  (types: ReadonlyArray<string>, word: string): Matcher =>
  (node, sourceCode) =>
    sourceCode.getFirstToken(node)?.value === word && types.includes(node.type);

const isUsing = (node: ESTree.Node): boolean =>
  node.type === "VariableDeclaration" && (node.kind === "using" || node.kind === "await using");

const multiline =
  (matcher: Matcher): Matcher =>
  (node, sourceCode) =>
    matcher(node, sourceCode) && !isSingleLine(node);

const anyOf =
  (...matchers: ReadonlyArray<Matcher>): Matcher =>
  (node, sourceCode) =>
    matchers.some((matcher) => matcher(node, sourceCode));

const isSinglelineBinding = (node: ESTree.Node): boolean => {
  const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
  return declaration?.type === "VariableDeclaration" && isSingleLine(node);
};

const hasLeadingComment = (node: ESTree.Node, sourceCode: SourceCode): boolean => {
  const previousLine = sourceCode.getTokenBefore(node)?.loc.end.line;
  return sourceCode.getCommentsBefore(node).some((comment) => comment.loc.start.line !== previousLine);
};

const TOP_LEVEL = "Program > :not(ImportDeclaration)";
const DECLARED_FUNCTION = ':matches(TSDeclareFunction, ExportNamedDeclaration[declaration.type="TSDeclareFunction"])';
const OVERLOADED_FUNCTION =
  ':matches(TSDeclareFunction, FunctionDeclaration, ExportNamedDeclaration[declaration.type="TSDeclareFunction"], ExportNamedDeclaration[declaration.type="FunctionDeclaration"])';
const SELECTORS = [TOP_LEVEL, DECLARED_FUNCTION, OVERLOADED_FUNCTION];

const PARENTS = new Set([
  "BlockStatement",
  "Program",
  "StaticBlock",
  "SwitchCase",
  "SwitchStatement",
  "TSInterfaceBody",
  "TSModuleBlock",
  "TSTypeLiteral",
]);

const SCOPES = [
  "BlockStatement",
  "SwitchStatement",
  "StaticBlock",
  "TSInterfaceBody",
  "TSModuleBlock",
  "TSTypeLiteral",
];

function getActualLastToken(node: ESTree.Node, sourceCode: SourceCode): Token {
  const semiToken = sourceCode.getLastToken(node)!;
  const prevToken = sourceCode.getTokenBefore(semiToken);
  const nextToken = sourceCode.getTokenAfter(semiToken);
  const isSemicolonLessStyle =
    prevToken &&
    nextToken &&
    prevToken.range[0] >= node.range[0] &&
    isPunctuator(semiToken, ";") &&
    !isTokenOnSameLine(prevToken, semiToken) &&
    isTokenOnSameLine(semiToken, nextToken);
  return isSemicolonLessStyle ? prevToken : semiToken;
}

function getReportLoc(node: ESTree.Node, sourceCode: SourceCode): Location {
  if (isSingleLine(node)) return node.loc;
  const line = node.loc.start.line;
  const sourceLine = sourceCode.lines[line - 1];
  if (sourceLine === undefined) throw new Error("Padding rule invariant: statement source line is missing");
  return { start: node.loc.start, end: { line, column: sourceLine.length } };
}

function hasPaddingLine(prevNode: ESTree.Node, nextNode: ESTree.Node, sourceCode: SourceCode): boolean {
  let prevToken: Token = getActualLastToken(prevNode, sourceCode);
  if (nextNode.loc.start.line - prevToken.loc.end.line < 2) return false;
  do {
    const token: Token = sourceCode.getTokenAfter(prevToken, { includeComments: true })!;
    if (token.loc.start.line - prevToken.loc.end.line >= 2) return true;
    prevToken = token;
  } while (prevToken.range[0] < nextNode.range[0]);
  return false;
}

export const requireReadableSpacingRule: CreateRule = {
  meta: {
    type: "layout",
    docs: { description: "Require readable spacing between declarations and logical statement groups." },
    fixable: "whitespace",
    hasSuggestions: false,
    schema: [],
    messages: {
      unexpectedBlankLine: "Unexpected blank line before this statement.",
      expectedBlankLine: "Expected blank line before this statement.",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const selected = new Map(SELECTORS.map((selector) => [selector, new Set<ESTree.Node>()]));
    const selector =
      (name: string): Matcher =>
      (node) =>
        selected.get(name)?.has(node) === true;
    const everything: Matcher = () => true;
    const declarations = anyOf(
      (node) => node.type === "FunctionDeclaration",
      keyword(["ClassDeclaration"], "class"),
      keyword(["TSInterfaceDeclaration"], "interface"),
      keyword(["TSTypeAliasDeclaration"], "type"),
    );
    const multilineBindings = anyOf(
      multiline(keyword(["VariableDeclaration"], "const")),
      multiline(keyword(["VariableDeclaration"], "let")),
      multiline(keyword(["VariableDeclaration"], "var")),
      multiline(isUsing),
    );
    const imports = keyword(["ImportDeclaration"], "import");
    const policies: ReadonlyArray<Policy> = [
      { always: true, prev: imports, next: everything },
      { always: true, prev: everything, next: selector(TOP_LEVEL) },
      { always: true, prev: selector(TOP_LEVEL), next: everything },
      { always: true, prev: everything, next: declarations },
      { always: true, prev: declarations, next: everything },
      { always: true, prev: everything, next: multilineBindings },
      { always: true, prev: multilineBindings, next: everything },
      {
        always: true,
        prev: everything,
        next: anyOf(
          keyword(["ReturnStatement"], "return"),
          keyword(["IfStatement"], "if"),
          keyword(["SwitchStatement"], "switch"),
          keyword(["TryStatement"], "try"),
          keyword(["ForStatement", "ForInStatement", "ForOfStatement"], "for"),
          keyword(["WhileStatement", "DoWhileStatement"], "while"),
          keyword(["DoWhileStatement"], "do"),
        ),
      },
      { always: true, prev: isBlockLikeStatement, next: everything },
      { always: false, prev: imports, next: imports },
      {
        always: false,
        prev: isSinglelineBinding,
        next: (node, code) => isSinglelineBinding(node) && !hasLeadingComment(node, code),
      },
      { always: false, prev: selector(DECLARED_FUNCTION), next: selector(OVERLOADED_FUNCTION) },
    ];
    const unlabeled = (node: ESTree.Node): ESTree.Node => (node.type === "LabeledStatement" ? unlabeled(node.body) : node);
    const requiresBlankLine = (prevNode: ESTree.Node, nextNode: ESTree.Node): boolean => {
      const prev = unlabeled(prevNode);
      const next = unlabeled(nextNode);
      return policies.findLast((policy) => policy.prev(prev, sourceCode) && policy.next(next, sourceCode))?.always === true;
    };
    const pendingPairs: Array<{ readonly prevNode: ESTree.Node; readonly nextNode: ESTree.Node }> = [];
    const scopes: Array<{ prevNode: ESTree.Node | null }> = [];
    const enterScope = () => {
      scopes.push({ prevNode: null });
    };
    const exitScope = () => {
      scopes.pop();
    };
    const verify = (node: ESTree.Node) => {
      if (!node.parent || !PARENTS.has(node.parent.type)) return;
      const scope = scopes.at(-1)!;
      if (scope.prevNode) pendingPairs.push({ prevNode: scope.prevNode, nextNode: node });
      scope.prevNode = node;
    };
    const verifyThenEnterScope = (node: ESTree.Node) => {
      verify(node);
      enterScope();
    };
    const report = (prevNode: ESTree.Node, nextNode: ESTree.Node) =>
      context.report({
        node: nextNode,
        messageId: "expectedBlankLine",
        loc: getReportLoc(nextNode, sourceCode),
        fix(fixer) {
          let prevToken = getActualLastToken(prevNode, sourceCode);
          const nextToken =
            sourceCode.getFirstTokenBetween(prevToken, nextNode, {
              includeComments: true,
              filter(token) {
                if (isTokenOnSameLine(prevToken, token)) {
                  prevToken = token;
                  return false;
                }
                return true;
              },
            })! || nextNode;
          return fixer.insertTextAfter(prevToken, isTokenOnSameLine(prevToken, nextToken) ? "\n\n" : "\n");
        },
      });
    return {
      Program: enterScope,
      "Program:exit": () => {
        for (const { prevNode, nextNode } of pendingPairs)
          if (requiresBlankLine(prevNode, nextNode) && !hasPaddingLine(prevNode, nextNode, sourceCode))
            report(prevNode, nextNode);
        exitScope();
      },
      ...Object.fromEntries(SCOPES.flatMap((type) => [[type, enterScope], [`${type}:exit`, exitScope]])),
      SwitchCase: verifyThenEnterScope,
      "SwitchCase:exit": exitScope,
      TSDeclareFunction: verifyThenEnterScope,
      "TSDeclareFunction:exit": exitScope,
      TSMethodSignature: verifyThenEnterScope,
      "TSMethodSignature:exit": exitScope,
      ":statement": verify,
      ...Object.fromEntries(SELECTORS.map((name) => [name, (node: ESTree.Node) => selected.get(name)?.add(node)])),
    };
  },
};
