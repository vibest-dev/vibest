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
	KindNumber
	KindJSON
)

type Output int

const (
	OutputJSON Output = iota
	OutputTerminal
	OutputNone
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
	Operation string
	HasBody   bool
	RequestID bool
	Preflight bool
	Project   bool
	Aliases   []string
	Body      []string
	Params    []Param
}

type Group struct {
	Name  string
	About string
}

type Operation struct {
	ID          string
	Group       string
	Method      string
	Path        string
	Summary     string
	About       string
	Stream      bool
	Binary      bool
	HasBody     bool
	Project     bool
	Environment bool
	Raw         bool
	Example     string
	Fields      []Field
	Returns     string
	Paged       bool
	Errors      []string
}

type Field struct {
	Name      string
	Place     Place
	Type      string
	Kind      Kind
	List      bool
	Required  bool
	LocalPath bool
	About     string
	Choices   []string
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
	File     bool
	Into     string
	Fixed    string
	NonEmpty bool
	Choices  []string
	Default  *string
	Flag     string
}
