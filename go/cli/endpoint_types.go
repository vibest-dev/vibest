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
	KindJSON
)

type Output int

const (
	OutputJSON Output = iota
	OutputTerminal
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
	NoContent bool
	RequestID bool
	Preflight bool
	Project   bool
	Body      []string
	Params    []Param
}

type Param struct {
	Field    string
	Name     string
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
