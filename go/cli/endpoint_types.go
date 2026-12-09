package cli

type Place int

const (
	PlacePath Place = iota
	PlaceQuery
	PlaceBody
)

type Kind int

const (
	KindText Kind = iota
	KindInt
	KindBool
)

type Output int

const (
	OutputJSON Output = iota
	OutputTitled
	OutputSessions
	OutputTerminal
	OutputQueued
	OutputRemoved
	OutputArray
	OutputObject
	OutputPage
)

type Endpoint struct {
	Command   []string
	Method    string
	Path      string
	Brief     string
	About     string
	Output    Output
	HasBody   bool
	RequestID bool
	Preflight bool
	Project   bool
	Aliases   []string
	Body      []string
	Params    []Param
}

type Param struct {
	Field    string
	Name     string
	Short    rune
	Help     string
	Place    Place
	Kind     Kind
	List     bool
	Required bool
	Index    int
	Stdin    bool
	NonEmpty bool
	Choices  []string
	Default  *string
}
