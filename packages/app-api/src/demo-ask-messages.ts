export const SPEC_MESSAGES = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [
        {
          id: "root",
          component: "Column",
          children: ["root_children_0", "root_children_1", "root_children_2"],
        },
        {
          id: "root_children_0",
          component: "Text",
          text: "The spec is in `artifacts/web-ui.md`. It adds **one page** and changes no stored data.\n\n- It shows what each agent does, live\n- It adds no setting",
        },
        {
          id: "root_children_1",
          component: "TextField",
          label: "What should change?",
          value: {
            "@path": "/note",
          },
          variant: "longText",
        },
        {
          id: "root_children_2",
          component: "Row",
          children: ["root_children_2_children_0", "root_children_2_children_1"],
        },
        {
          id: "root_children_2_children_0",
          component: "Button",
          child: "root_children_2_children_0_child",
          variant: "primary",
          action: {
            event: {
              name: "reply",
              userMessage: "Approved: implement the spec.",
            },
          },
        },
        {
          id: "root_children_2_children_0_child",
          component: "Text",
          text: "Approve",
        },
        {
          id: "root_children_2_children_1",
          component: "Button",
          child: "root_children_2_children_1_child",
          action: {
            event: {
              name: "reply",
              userMessage: {
                "@call": "formatString",
                args: {
                  value: "Not yet. Change this first: ${/note}",
                },
              },
            },
          },
          "@checks": [
            {
              condition: {
                "@call": "required",
                args: {
                  value: {
                    "@path": "/note",
                  },
                },
              },
              message: "Write what should change",
            },
          ],
        },
        {
          id: "root_children_2_children_1_child",
          component: "Text",
          text: "Ask for changes",
        },
      ],
      dataModel: {
        note: "",
      },
    },
  },
]

export const BACKUP_MESSAGES = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: "main",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [
        {
          id: "root",
          component: "Column",
          children: [
            "root_children_0",
            "root_children_1",
            "root_children_2",
            "root_children_3",
            "root_children_4",
            "root_children_5",
            "root_children_6",
            "root_children_7",
          ],
        },
        {
          id: "root_children_0",
          component: "Text",
          text: "The database is **18 GB** and grows by about 1 GB a month. Both places are encrypted; they differ in price and distance.",
        },
        {
          id: "root_children_1",
          component: "ChoicePicker",
          label: "Place",
          options: [
            {
              label: "A second region: 14 € a month, survives an outage of the first",
              value: "region",
            },
            {
              label: "The same region: 6 € a month, faster to bring back",
              value: "same",
            },
          ],
          value: {
            "@path": "/place",
          },
        },
        {
          id: "root_children_2",
          component: "ChoicePicker",
          label: "Keep each backup for",
          options: [
            {
              label: "7 days",
              value: "7",
            },
            {
              label: "30 days",
              value: "30",
            },
            {
              label: "90 days",
              value: "90",
            },
          ],
          value: {
            "@path": "/days",
          },
          displayStyle: "chips",
        },
        {
          id: "root_children_3",
          component: "CheckBox",
          label: "Tell me when a backup fails",
          value: {
            "@path": "/alert",
          },
        },
        {
          id: "root_children_4",
          component: "Divider",
        },
        {
          id: "root_children_5",
          component: "TextField",
          label: "Your own words",
          value: {
            "@path": "/note",
          },
          variant: "longText",
          placeholder: "For example: never during the day",
        },
        {
          id: "root_children_6",
          component: "Row",
          children: ["root_children_6_children_0", "root_children_6_children_1"],
        },
        {
          id: "root_children_6_children_0",
          component: "Button",
          child: "root_children_6_children_0_child",
          variant: "primary",
          action: {
            event: {
              name: "reply",
              userMessage: {
                "@call": "formatString",
                args: {
                  value: "Set it up: place=${/place}, keep ${/days} days, alert=${/alert}. ${/note}",
                },
              },
            },
          },
          "@checks": [
            {
              condition: {
                "@call": "required",
                args: {
                  value: {
                    "@path": "/place",
                  },
                },
              },
              message: "Choose a place",
            },
          ],
        },
        {
          id: "root_children_6_children_0_child",
          component: "Text",
          text: "Set it up",
        },
        {
          id: "root_children_6_children_1",
          component: "Button",
          child: "root_children_6_children_1_child",
          action: {
            event: {
              name: "reply",
              userMessage: {
                "@call": "formatString",
                args: {
                  value: "Change nothing yet and answer this first: ${/note}",
                },
              },
            },
          },
          "@checks": [
            {
              condition: {
                "@call": "required",
                args: {
                  value: {
                    "@path": "/note",
                  },
                },
              },
              message: "Write your question",
            },
          ],
        },
        {
          id: "root_children_6_children_1_child",
          component: "Text",
          text: "Answer my question first",
        },
        {
          id: "root_children_7",
          component: "Text",
          text: "Covers a new bucket and one entry in the job table; no change to stored data.",
          variant: "caption",
        },
      ],
      dataModel: {
        place: ["region"],
        days: ["30"],
        alert: true,
        note: "",
      },
    },
  },
]
